"use client";

import React, { useState, useEffect } from "react";
import type { TradingAccountRow, RiskStrategyRow } from "@/db/schema";
import {
  authorizeDerivBrowserDirect,
  dryRunBrowserDerivProposal,
  sanitizeDerivAppId,
  type BrowserDryRunReceipt,
} from "@/lib/deriv-browser-bridge";
import {
  KeyRound,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Radio,
  RefreshCw,
  Trash2,
  X,
  CheckCircle2,
  FlaskConical,
  Info,
} from "lucide-react";

interface DerivOrderBridgeModalProps {
  open: boolean;
  onClose: () => void;
  account: TradingAccountRow;
  sessionToken: string;
  onSessionTokenChanged: (token: string, appId: string) => void;
  wsConnected: boolean;
  latencyMs: number;
  onAccountAndRiskUpdated: (
    nextAccount: TradingAccountRow,
    nextRisk?: RiskStrategyRow
  ) => void;
  onNotify: (
    msg: string,
    tone?: "emerald" | "cyan" | "amber" | "crimson"
  ) => void;
}

export function DerivOrderBridgeModal({
  open,
  onClose,
  account,
  sessionToken,
  onSessionTokenChanged,
  wsConnected,
  latencyMs,
  onAccountAndRiskUpdated,
  onNotify,
}: DerivOrderBridgeModalProps) {
  const [appId, setAppId] = useState<string>(account.derivAppId || "1089");
  const [tokenInput, setTokenInput] = useState<string>("");
  const [activateOnSave, setActivateOnSave] = useState<boolean>(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [dryRunReceipt, setDryRunReceipt] =
    useState<BrowserDryRunReceipt | null>(null);

  useEffect(() => {
    setAppId(account.derivAppId || "1089");
  }, [account.derivAppId]);

  if (!open) return null;

  const isLiveBridge = account.executionMode === "DERIV_LIVE_WS";

  const resolveActiveToken = async (): Promise<{
    token: string;
    resolvedAppId: string;
  }> => {
    const typed = tokenInput.trim();
    const { appId: cleanApp } = sanitizeDerivAppId(appId);
    if (typed) {
      return { token: typed, resolvedAppId: cleanApp };
    }
    if (sessionToken.trim()) {
      return { token: sessionToken.trim(), resolvedAppId: cleanApp };
    }
    if (account.hasEncryptedToken) {
      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESTORE_SESSION_CREDENTIALS" }),
      });
      const data = await res.json();
      if (data.hasCredentials && data.apiToken) {
        onSessionTokenChanged(data.apiToken, data.appId || cleanApp);
        return {
          token: String(data.apiToken),
          resolvedAppId: String(data.appId || cleanApp),
        };
      }
    }
    throw new Error("Please paste your Deriv API token first.");
  };

  const handleAuthorizeAndEncrypt = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    const rawToken = tokenInput.trim();
    if (!rawToken) {
      setErrorBanner("Please paste your Deriv Live (CR) or Demo (VRTC) API token.");
      return;
    }

    setBusy("AUTH_SAVE");
    try {
      const { appId: cleanApp, wasAutoCorrected } = sanitizeDerivAppId(appId);
      if (wasAutoCorrected) {
        setAppId("1089");
      }

      // Step 1: Authorize & fetch live balance directly from the user's browser WebSocket
      // (Avoids Cloudflare HTTP 520 datacenter/US server IP blocks!)
      const auth = await authorizeDerivBrowserDirect({
        token: rawToken,
        appId: cleanApp,
        strictVrtcOnly: account.strictVrtcGuard,
      });

      setAppId(auth.usedAppId);

      // Step 2: Encrypt token with AES-256-GCM on server & persist verified account state
      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VAULT_SAVE_BROWSER_VERIFIED",
          apiToken: rawToken,
          appId: auth.usedAppId,
          auth,
          activateLiveExecution: activateOnSave,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || "Failed to save encrypted Deriv session");
        return;
      }

      onSessionTokenChanged(rawToken, auth.usedAppId);
      if (data.account) {
        onAccountAndRiskUpdated(data.account, data.risk);
      }
      setTokenInput("");

      onNotify(
        data.message ||
          `Connected Deriv ${auth.isVirtual ? "Demo" : "LIVE"} (${auth.loginid}) • ${auth.balance.toFixed(2)} ${auth.currency}`,
        auth.hasTradeScope ? "emerald" : "amber"
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Could not authorize Deriv API token. Verify your token at app.deriv.com/account/api-token."
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDryRunProposal = async () => {
    setErrorBanner(null);
    setBusy("DRY_RUN");
    try {
      const { token, resolvedAppId } = await resolveActiveToken();
      const receipt = await dryRunBrowserDerivProposal({
        token,
        appId: resolvedAppId,
        strictVrtcOnly: account.strictVrtcGuard,
        symbol: account.selectedSymbol || "R_100",
        contractType: "DIGITOVER",
        barrier: 2,
        tickDuration: 1,
        stake: 1.0,
      });
      setDryRunReceipt(receipt);
      onNotify(
        `Dry-Run Quote OK on ${receipt.auth.loginid}: Proposal #${receipt.proposalId.slice(0, 8)}… (${receipt.auth.latencyMs}ms)`,
        "cyan"
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Dry-run WebSocket test failed"
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSetExecutionMode = async (
    nextMode: "PAPER_SIMULATOR" | "DERIV_LIVE_WS"
  ) => {
    setErrorBanner(null);
    setBusy("SET_MODE");
    try {
      if (nextMode === "DERIV_LIVE_WS") {
        // Ensure browser session token is loaded and live
        await resolveActiveToken();
      }

      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_EXECUTION_MODE",
          executionMode: nextMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || "Unable to switch execution mode");
        return;
      }
      if (data.account) {
        onAccountAndRiskUpdated(data.account);
      }
      onNotify(
        nextMode === "DERIV_LIVE_WS"
          ? `Active Order Routing: REAL DERIV WEBSOCKET (${data.account.derivLoginId})`
          : "Active Order Routing: Paper Quant Simulator",
        nextMode === "DERIV_LIVE_WS" ? "emerald" : "cyan"
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Connect your Deriv API token below first."
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSyncBalance = async () => {
    setErrorBanner(null);
    setBusy("SYNC_BAL");
    try {
      const { token, resolvedAppId } = await resolveActiveToken();
      const auth = await authorizeDerivBrowserDirect({
        token,
        appId: resolvedAppId,
        strictVrtcOnly: account.strictVrtcGuard,
      });

      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SYNC_BROWSER_BALANCE",
          balance: auth.balance,
          loginid: auth.loginid,
          currency: auth.currency,
          isVirtual: auth.isVirtual,
        }),
      });
      const data = await res.json();
      if (data.account) {
        onAccountAndRiskUpdated(data.account);
      }
      onNotify(
        `Synced Deriv balance (${auth.loginid}): ${auth.balance.toFixed(2)} ${auth.currency}`,
        "cyan"
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Balance sync failed"
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeToken = async () => {
    setErrorBanner(null);
    setBusy("REVOKE");
    try {
      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVOKE_TOKEN" }),
      });
      const data = await res.json();
      onSessionTokenChanged("", "1089");
      if (data.account) {
        onAccountAndRiskUpdated(data.account);
      }
      setDryRunReceipt(null);
      onNotify("Purged AES-256-GCM token from vault.", "amber");
    } finally {
      setBusy(null);
    }
  };

  const handleToggleVrtcGuard = async (nextGuard: boolean) => {
    setErrorBanner(null);
    setBusy("VRTC_GUARD");
    try {
      const res = await fetch("/api/deriv/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_STRICT_VRTC_GUARD",
          strictVrtcGuard: nextGuard,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || "Unable to update Demo-Only Lock");
        return;
      }
      if (data.account) {
        onAccountAndRiskUpdated(data.account);
      }
      onNotify(
        nextGuard
          ? "Demo-Only Safety Lock ON (VRTC accounts only)."
          : "Live & Demo Accounts Unlocked (CR / MF / VRTC all allowed).",
        nextGuard ? "cyan" : "emerald"
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg max-w-2xl w-full overflow-hidden shadow-2xl my-6">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#1E293B] bg-[#0B0F16] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#00E599]" />
            <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
              DERIV LIVE &amp; DEMO ORDER BRIDGE (BROWSER-DIRECT WS + AES-256-GCM)
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-[#94A3B8] hover:text-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Pipeline Overview Banner */}
          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B] space-y-2 font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#94A3B8]">Direct Browser Pipeline:</span>
              <span className="text-[#38BDF8] font-bold">
                authorize → balance → proposal → buy → proposal_open_contract
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#94A3B8]">Deriv Edge Stream:</span>
              <span
                className={wsConnected ? "text-[#00E599]" : "text-[#38BDF8]"}
              >
                {wsConnected
                  ? `CONNECTED (${latencyMs}ms)`
                  : "MULTI-NODE FAILOVER READY (ws / green / blue.derivws.com)"}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1E293B]">
              <span className="text-[#94A3B8]">Supported Deriv Accounts:</span>
              <span className="flex items-center gap-1 text-[#00E599] font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {account.strictVrtcGuard
                  ? "DEMO (VRTC) ONLY LOCK ACTIVE"
                  : "LIVE REAL (CR / MF) & DEMO (VRTC) UNLOCKED"}
              </span>
            </div>
          </div>

          {errorBanner && (
            <div className="p-3 rounded bg-[#FF444F]/15 border border-[#FF444F]/50 text-[#FF444F] font-mono text-xs flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorBanner}</span>
            </div>
          )}

          {/* Execution Engine Mode Selector */}
          <div className="space-y-1.5">
            <label className="block text-[#94A3B8] font-semibold">
              Active Order Routing Engine
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleSetExecutionMode("PAPER_SIMULATOR")}
                className={`p-3 rounded border text-left transition ${
                  !isLiveBridge
                    ? "bg-[#131B27] border-[#38BDF8] text-[#F1F5F9]"
                    : "bg-[#0B0F16] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]"
                }`}
              >
                <div className="font-display font-bold text-xs flex items-center justify-between">
                  <span>PAPER QUANT SIMULATOR</span>
                  {!isLiveBridge && (
                    <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
                  )}
                </div>
                <div className="text-[11px] text-[#94A3B8] mt-1">
                  Internal synthetic settlement ($10k virtual sandbox).
                </div>
              </button>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleSetExecutionMode("DERIV_LIVE_WS")}
                className={`p-3 rounded border text-left transition ${
                  isLiveBridge
                    ? "bg-[#131B27] border-[#00E599] text-[#F1F5F9] shadow-[0_0_16px_rgba(0,229,153,0.12)]"
                    : "bg-[#0B0F16] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]"
                }`}
              >
                <div className="font-display font-bold text-xs flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-[#00E599]" />
                    REAL DERIV API ORDER BRIDGE
                  </span>
                  {isLiveBridge && (
                    <span className="w-2 h-2 rounded-full bg-[#00E599]" />
                  )}
                </div>
                <div className="text-[11px] text-[#94A3B8] mt-1">
                  Executes real proposal → buy orders on Deriv ({account.derivLoginId || "Connect Below"}).
                </div>
              </button>
            </div>
          </div>

          {/* Stored Vault Credential Card if Present */}
          {account.hasEncryptedToken && (
            <div className="p-3 rounded bg-[#111824] border border-[#00E599]/35 flex flex-wrap items-center justify-between gap-3 font-mono">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-[#F1F5F9] font-bold">
                  <Lock className="w-3.5 h-3.5 text-[#00E599]" />
                  <span>Connected Account: {account.derivLoginId}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      account.derivIsVirtual
                        ? "bg-[#38BDF8]/20 text-[#38BDF8]"
                        : "bg-[#00E599]/20 text-[#00E599]"
                    }`}
                  >
                    {account.derivIsVirtual
                      ? "DEMO VIRTUAL (VRTC)"
                      : "LIVE REAL ACCOUNT"}
                  </span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Token: {account.maskedApiToken} • Scopes:{" "}
                  {(account.derivTokenScopes || []).join(", ") || "read, trade"}{" "}
                  • App ID: {account.derivAppId}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncBalance}
                  disabled={busy !== null}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#151C28] border border-[#1E293B] text-[#38BDF8] hover:border-[#38BDF8]/50 transition"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${
                      busy === "SYNC_BAL" ? "animate-spin" : ""
                    }`}
                  />
                  <span>Sync Balance</span>
                </button>
                <button
                  type="button"
                  onClick={handleRevokeToken}
                  disabled={busy !== null}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#FF444F]/15 border border-[#FF444F]/35 text-[#FF444F] hover:bg-[#FF444F]/25 transition"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Disconnect</span>
                </button>
              </div>
            </div>
          )}

          {/* Authorize & Encrypt New Token Form */}
          <form
            onSubmit={handleAuthorizeAndEncrypt}
            className="p-3.5 rounded bg-[#0B0F16] border border-[#1E293B] space-y-3"
          >
            <div className="font-display font-bold text-[#F1F5F9] flex items-center justify-between">
              <span>Connect Deriv Live (CR) or Demo (VRTC) Account</span>
              <span className="text-[10px] font-mono text-[#64748B]">
                app.deriv.com/account/api-token
              </span>
            </div>

            <div className="p-2.5 rounded bg-[#151C28]/70 border border-[#1E293B] flex items-start gap-2 text-[11px] text-[#CBD5E1]">
              <Info className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
              <div>
                <strong>How to connect your Live Deriv account:</strong> On{" "}
                <span className="font-mono text-[#38BDF8]">
                  app.deriv.com/account/api-token
                </span>
                , switch the top-left account dropdown to your{" "}
                <strong className="text-[#00E599]">Real (USD/USDT)</strong>{" "}
                account first, tick <strong>Read</strong> +{" "}
                <strong>Trade</strong>, create the token, and paste it below.
                Leave App ID as <code className="text-[#00E599]">1089</code>{" "}
                unless you registered a numeric Deriv App ID.
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Deriv App ID (Numeric)
                </label>
                <input
                  type="text"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="1089"
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">
                  Deriv API Token (Live CR... or Demo VRTC... with Read + Trade)
                </label>
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder={
                    account.hasEncryptedToken
                      ? `Stored: ${account.maskedApiToken} (paste new Live or Demo token)`
                      : "Paste your Deriv Live or Demo API token..."
                  }
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>
            </div>

            <label className="flex items-center justify-between text-[11px] text-[#CBD5E1] cursor-pointer">
              <span>
                Immediately route trades to this Deriv account upon connection
              </span>
              <input
                type="checkbox"
                checked={activateOnSave}
                onChange={(e) => setActivateOnSave(e.target.checked)}
                className="accent-[#00E599] w-4 h-4"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleDryRunProposal}
                disabled={
                  busy !== null ||
                  (!tokenInput.trim() && !account.hasEncryptedToken)
                }
                className="flex items-center gap-1.5 px-3 py-2 rounded bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40 font-mono font-semibold hover:bg-[#38BDF8]/25 transition disabled:opacity-40"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                <span>
                  {busy === "DRY_RUN"
                    ? "Testing Proposal..."
                    : "Dry-Run Proposal Test (No Buy)"}
                </span>
              </button>

              <button
                type="submit"
                disabled={busy !== null || !tokenInput.trim()}
                className="flex items-center gap-1.5 px-4 py-2 rounded bg-[#00E599] text-[#04120C] font-display font-bold hover:bg-[#00E599]/90 transition disabled:opacity-40"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {busy === "AUTH_SAVE"
                    ? "Connecting to Deriv..."
                    : "Connect & Encrypt Deriv Account"}
                </span>
              </button>
            </div>
          </form>

          {/* Dry-Run Proposal Receipt Inspector */}
          {dryRunReceipt && (
            <div className="p-3 rounded bg-[#080B10] border border-[#38BDF8]/45 space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-[#38BDF8] font-bold">
                <span>
                  LIVE DRY-RUN RECEIPT (authorize → balance → proposal OK)
                </span>
                <span>{dryRunReceipt.auth.latencyMs}ms</span>
              </div>
              <div className="text-[#CBD5E1]">
                Account: <strong>{dryRunReceipt.auth.loginid}</strong> (
                {dryRunReceipt.auth.balance.toFixed(2)}{" "}
                {dryRunReceipt.auth.currency}) • Proposal ID:{" "}
                <strong className="text-[#00E599]">
                  {dryRunReceipt.proposalId}
                </strong>
              </div>
              <div className="text-[#94A3B8]">
                Quote: {dryRunReceipt.symbol} {dryRunReceipt.contractType} •
                Spot {dryRunReceipt.spot} • Ask ${dryRunReceipt.askPrice} →
                Payout ${dryRunReceipt.payout} (+{dryRunReceipt.payoutPct}%)
              </div>
              <div className="text-[10px] text-[#64748B] truncate">
                {dryRunReceipt.longcode}
              </div>
            </div>
          )}

          {/* Optional Demo-Only Safety Lock Toggle */}
          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`w-4 h-4 ${
                  account.strictVrtcGuard ? "text-[#38BDF8]" : "text-[#00E599]"
                }`}
              />
              <div>
                <div className="font-display font-bold text-[#F1F5F9]">
                  Optional Demo-Only Lock:{" "}
                  <span
                    className={
                      account.strictVrtcGuard
                        ? "text-[#38BDF8]"
                        : "text-[#00E599]"
                    }
                  >
                    {account.strictVrtcGuard
                      ? "ON (BLOCKS REAL CR ACCOUNTS)"
                      : "OFF (LIVE CR & DEMO VRTC ALLOWED)"}
                  </span>
                </div>
                <div className="text-[11px] text-[#64748B]">
                  Keep OFF to connect &amp; trade on your Deriv Live (CR) account, or turn ON to restrict to Demo (VRTC) only.
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleToggleVrtcGuard(!account.strictVrtcGuard)}
              disabled={busy !== null}
              className={`px-3 py-1.5 rounded text-[11px] font-mono font-bold border transition ${
                account.strictVrtcGuard
                  ? "bg-[#00E599]/20 border-[#00E599]/40 text-[#00E599]"
                  : "bg-[#151C28] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]"
              }`}
            >
              {account.strictVrtcGuard
                ? "Unlock Live CR Accounts"
                : "Enable Demo-Only Lock"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
