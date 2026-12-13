import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  tradingAccounts,
  riskStrategies,
  sanitizeAccountForClient,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  encryptDerivToken,
  decryptDerivToken,
  maskDerivToken,
  isCustomVaultSecretConfigured,
} from "@/lib/crypto-vault";
import {
  verifyAndAuthorizeDerivToken,
  quoteRealDerivProposalDryRun,
  StrictVrtcSafetyError,
} from "@/lib/deriv-ws-bridge";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

function buildVaultMeta() {
  return {
    cipher: "AES-256-GCM",
    ivBits: 96,
    authTagBits: 128,
    customSecretConfigured: isCustomVaultSecretConfigured(),
    wsEndpoint:
      process.env.DERIV_WS_ENDPOINT?.trim() ||
      "wss://ws.derivws.com/websockets/v3",
  };
}

export async function GET() {
  try {
    await ensureSeeded();
    const [account] = await db.select().from(tradingAccounts).limit(1);
    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    return NextResponse.json({
      account: sanitizeAccountForClient(account),
      vault: buildVaultMeta(),
    });
  } catch (error) {
    console.error("GET /api/deriv/bridge error:", error);
    return NextResponse.json(
      { error: "Failed to load Deriv Order Bridge status" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const action = (body.action as string) || "AUTHORIZE_AND_SAVE";

    const [account] = await db.select().from(tradingAccounts).limit(1);
    const [risk] = await db.select().from(riskStrategies).limit(1);

    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    // 1. BROWSER-DIRECT VERIFIED SESSION -> AES-256-GCM ENCRYPT & PERSIST
    // Bypasses Cloudflare HTTP 520 datacenter/US server IP blocks by authenticating from the user's browser WS
    if (action === "VAULT_SAVE_BROWSER_VERIFIED") {
      const rawToken = String(body.apiToken ?? "").trim();
      const rawAppId = String(body.appId ?? account.derivAppId ?? "1089").trim();
      const appId = /^\d{1,10}$/.test(rawAppId) ? rawAppId : "1089";
      const auth = body.auth as
        | {
            loginid: string;
            isVirtual: boolean;
            isVrtcAccount: boolean;
            currency: string;
            balance: number;
            scopes: string[];
            hasTradeScope: boolean;
          }
        | undefined;

      if (!rawToken || !auth || !auth.loginid) {
        return NextResponse.json(
          { error: "Missing verified Deriv session or API token." },
          { status: 400 }
        );
      }

      if (account.strictVrtcGuard && !auth.isVirtual) {
        return NextResponse.json(
          {
            error: `Demo-Only Lock is active, blocking Live account (${auth.loginid}). Toggle Demo-Only Lock OFF to connect your Live Deriv account.`,
            code: "STRICT_VRTC_GUARD_LOCKED",
          },
          { status: 403 }
        );
      }

      const activateLive =
        body.activateLiveExecution !== false && auth.hasTradeScope;

      const encryptedToken = encryptDerivToken(rawToken);
      const masked = maskDerivToken(rawToken);
      const numericBalance = Number(Number(auth.balance ?? 0).toFixed(2));

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          derivAppId: appId,
          encryptedApiToken: encryptedToken,
          maskedApiToken: masked,
          derivLoginId: String(auth.loginid),
          derivCurrency: String(auth.currency || "USD"),
          derivIsVirtual: Boolean(auth.isVirtual),
          vrtcVerified: auth.isVirtual ? true : account.vrtcVerified,
          vrtcVerifiedLoginId: auth.isVirtual
            ? String(auth.loginid)
            : account.vrtcVerifiedLoginId,
          derivTokenScopes: Array.isArray(auth.scopes) ? auth.scopes : [],
          balance: numericBalance,
          startingBalance: numericBalance,
          sessionPnl: 0.0,
          executionMode: activateLive
            ? "DERIV_LIVE_WS"
            : account.executionMode,
          accountMode: auth.isVirtual ? "DEMO_VRTC_LIVE" : "REAL_CR_LIVE",
          lastBridgeSyncAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      let updatedRisk = risk;
      if (risk) {
        [updatedRisk] = await db
          .update(riskStrategies)
          .set({
            pnlAnchor: 0.0,
            peakBalance: numericBalance,
            currentDrawdownPct: 0.0,
            sessionLossLockTriggered: false,
            sessionProfitLockTriggered: false,
            consecutiveLossCounter: 0,
            updatedAt: new Date(),
          })
          .where(eq(riskStrategies.id, risk.id))
          .returning();
      }

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
        risk: updatedRisk,
        vault: buildVaultMeta(),
        message: auth.hasTradeScope
          ? `Connected ${auth.isVirtual ? "Demo" : "LIVE"} Deriv Account ${auth.loginid} (${numericBalance.toFixed(2)} ${auth.currency}) • Encrypted with AES-256-GCM!`
          : `Connected ${auth.loginid} (${numericBalance.toFixed(2)} ${auth.currency}), but token lacks 'Trade' scope. Enable 'Trade' at app.deriv.com/account/api-token to place orders.`,
      });
    }

    // 2. RESTORE ENCRYPTED TOKEN INTO CLIENT SESSION MEMORY ON PAGE RELOAD
    if (action === "RESTORE_SESSION_CREDENTIALS") {
      if (!account.encryptedApiToken) {
        return NextResponse.json({ hasCredentials: false });
      }
      try {
        const decryptedToken = decryptDerivToken(account.encryptedApiToken);
        return NextResponse.json({
          hasCredentials: true,
          apiToken: decryptedToken,
          appId: account.derivAppId || "1089",
          loginid: account.derivLoginId,
        });
      } catch {
        return NextResponse.json({
          hasCredentials: false,
          error: "Vault key changed; please re-authorize your Deriv API token.",
        });
      }
    }

    // 3. SYNC AUTHORITATIVE BROWSER BALANCE TO POSTGRESQL
    if (action === "SYNC_BROWSER_BALANCE") {
      const liveBal = Number(Number(body.balance ?? account.balance).toFixed(2));
      const pnlDelta = Number(
        (liveBal - account.startingBalance).toFixed(2)
      );

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          balance: liveBal,
          sessionPnl: pnlDelta,
          ...(typeof body.loginid === "string"
            ? { derivLoginId: body.loginid }
            : {}),
          ...(typeof body.currency === "string"
            ? { derivCurrency: body.currency }
            : {}),
          ...(typeof body.isVirtual === "boolean"
            ? { derivIsVirtual: body.isVirtual }
            : {}),
          lastBridgeSyncAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
      });
    }

    // 4. SERVER-DIRECT AUTHORIZE FALLBACK (for non-Cloudflare-blocked EU/Asia VPS hosts)
    if (action === "AUTHORIZE_AND_SAVE") {
      const rawToken = String(body.apiToken ?? "").trim();
      const rawAppId = String(
        body.appId ?? account.derivAppId ?? "1089"
      ).trim();
      const appId = /^\d{1,10}$/.test(rawAppId) ? rawAppId : "1089";
      const activateLive = body.activateLiveExecution !== false;

      if (!rawToken) {
        return NextResponse.json(
          { error: "Please paste a valid Deriv API token." },
          { status: 400 }
        );
      }

      const auth = await verifyAndAuthorizeDerivToken({
        token: rawToken,
        appId,
        requireVirtualVrtc: account.strictVrtcGuard,
        requireTradeScope: false,
      });

      const encryptedToken = encryptDerivToken(rawToken);
      const masked = maskDerivToken(rawToken);

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          derivAppId: appId,
          encryptedApiToken: encryptedToken,
          maskedApiToken: masked,
          derivLoginId: auth.loginid,
          derivCurrency: auth.currency,
          derivIsVirtual: auth.isVirtual,
          vrtcVerified: auth.isVrtcAccount ? true : account.vrtcVerified,
          vrtcVerifiedLoginId: auth.isVrtcAccount
            ? auth.loginid
            : account.vrtcVerifiedLoginId,
          derivTokenScopes: auth.scopes,
          balance: auth.balance,
          startingBalance: auth.balance,
          sessionPnl: 0.0,
          executionMode:
            activateLive && auth.hasTradeScope
              ? "DERIV_LIVE_WS"
              : account.executionMode,
          accountMode: auth.isVirtual ? "DEMO_VRTC_LIVE" : "REAL_CR_LIVE",
          lastBridgeSyncAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      let updatedRisk = risk;
      if (risk) {
        [updatedRisk] = await db
          .update(riskStrategies)
          .set({
            pnlAnchor: 0.0,
            peakBalance: auth.balance,
            currentDrawdownPct: 0.0,
            sessionLossLockTriggered: false,
            sessionProfitLockTriggered: false,
            consecutiveLossCounter: 0,
            updatedAt: new Date(),
          })
          .where(eq(riskStrategies.id, risk.id))
          .returning();
      }

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
        risk: updatedRisk,
        auth,
        vault: buildVaultMeta(),
        message: `Connected ${auth.loginid} (${auth.balance.toFixed(2)} ${auth.currency}) • Encrypted with AES-256-GCM.`,
      });
    }

    // 5. SERVER-DIRECT DRY-RUN PROPOSAL FALLBACK
    if (action === "DRY_RUN_PROPOSAL") {
      const inlineToken = String(body.apiToken ?? "").trim();
      const tokenToUse = inlineToken
        ? inlineToken
        : account.encryptedApiToken
        ? decryptDerivToken(account.encryptedApiToken)
        : "";

      if (!tokenToUse) {
        return NextResponse.json(
          { error: "Paste a Deriv API token or save one in the vault first." },
          { status: 400 }
        );
      }

      const rawAppId = String(
        body.appId ?? account.derivAppId ?? "1089"
      ).trim();
      const appId = /^\d{1,10}$/.test(rawAppId) ? rawAppId : "1089";

      const receipt = await quoteRealDerivProposalDryRun({
        token: tokenToUse,
        appId,
        requireVirtualVrtc: account.strictVrtcGuard,
        symbol: String(body.symbol ?? account.selectedSymbol ?? "R_100"),
        contractType: String(body.contractType ?? "DIGITOVER"),
        barrier:
          body.barrier !== undefined && body.barrier !== null
            ? Number(body.barrier)
            : 2,
        tickDuration: Number(body.tickDuration ?? 1),
        stake: Number(body.stake ?? 1.0),
      });

      return NextResponse.json({
        receipt,
        vault: buildVaultMeta(),
      });
    }

    // 6. SWITCH EXECUTION MODE ("PAPER_SIMULATOR" | "DERIV_LIVE_WS")
    if (action === "SET_EXECUTION_MODE") {
      const nextMode =
        body.executionMode === "DERIV_LIVE_WS"
          ? "DERIV_LIVE_WS"
          : "PAPER_SIMULATOR";

      if (nextMode === "DERIV_LIVE_WS") {
        if (!account.encryptedApiToken) {
          return NextResponse.json(
            {
              error:
                "Connect & encrypt your Deriv API token below before enabling Live Deriv WebSocket Order Execution.",
            },
            { status: 400 }
          );
        }

        decryptDerivToken(account.encryptedApiToken);

        const scopes = account.derivTokenScopes || [];
        if (scopes.length > 0 && !scopes.includes("trade")) {
          return NextResponse.json(
            {
              error: `Connected token (${account.derivLoginId}) only has [${scopes.join(", ")}] permission. Generate a token with 'Trade' checked at app.deriv.com/account/api-token to execute live orders.`,
            },
            { status: 400 }
          );
        }

        if (account.strictVrtcGuard && !account.derivIsVirtual) {
          return NextResponse.json(
            {
              error:
                "Demo-Only Lock is currently ON. Toggle Demo-Only Lock OFF below to execute on your Live CR account.",
            },
            { status: 403 }
          );
        }
      }

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          executionMode: nextMode,
          accountMode:
            nextMode === "PAPER_SIMULATOR"
              ? "DEMO"
              : account.derivIsVirtual
              ? "DEMO_VRTC_LIVE"
              : "REAL_CR_LIVE",
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
      });
    }

    // 7. TOGGLE DEMO-ONLY SAFETY GUARD (Optional — user can lock/unlock anytime)
    if (action === "SET_STRICT_VRTC_GUARD") {
      const nextGuard = Boolean(body.strictVrtcGuard);
      const shouldRevertToSim = !account.derivIsVirtual && nextGuard;

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          strictVrtcGuard: nextGuard,
          ...(shouldRevertToSim ? { executionMode: "PAPER_SIMULATOR" } : {}),
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
      });
    }

    // 8. PURGE / REVOKE ENCRYPTED TOKEN FROM VAULT
    if (action === "REVOKE_TOKEN") {
      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          encryptedApiToken: null,
          maskedApiToken: null,
          derivLoginId: null,
          derivTokenScopes: [],
          executionMode: "PAPER_SIMULATOR",
          accountMode: "DEMO",
          masterAutoTrade: false,
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      return NextResponse.json({
        account: sanitizeAccountForClient(updatedAccount),
        message:
          "Purged encrypted Deriv API token from vault and switched to Paper Simulator.",
      });
    }

    return NextResponse.json(
      { error: "Unknown bridge action" },
      { status: 400 }
    );
  } catch (error) {
    if (error instanceof StrictVrtcSafetyError) {
      return NextResponse.json(
        {
          error: error.message,
          code: "STRICT_VRTC_VIOLATION",
          detectedLoginId: error.loginid,
        },
        { status: 403 }
      );
    }

    const message =
      error instanceof Error
        ? error.message
        : "Deriv WebSocket Order Bridge error";
    console.error("POST /api/deriv/bridge error:", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
