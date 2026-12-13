"use client";

import { SYMBOL_MAP } from "./deriv-markets";
import { extractLastDigit } from "./quant-engine";

export interface BrowserDerivAuthInfo {
  loginid: string;
  isVirtual: boolean;
  isVrtcAccount: boolean;
  currency: string;
  balance: number;
  scopes: string[];
  hasTradeScope: boolean;
  email?: string;
  fullname?: string;
  usedAppId: string;
  endpoint: string;
  latencyMs: number;
}

export interface BrowserDryRunReceipt {
  auth: BrowserDerivAuthInfo;
  proposalId: string;
  symbol: string;
  contractType: string;
  askPrice: number;
  payout: number;
  payoutPct: number;
  spot: number;
  longcode: string;
}

export interface BrowserLiveOrderSpec {
  queueIdx: number;
  botCode: string;
  symbol: string;
  contractType: string;
  barrier: number | null;
  tickDuration: number;
  stake: number;
  source: "AUTOTRADE" | "SIGNAL_ONE_CLICK" | "MANUAL_EXEC";
}

export interface BrowserLiveOrderSettlement {
  queueIdx: number;
  botCode: string;
  symbol: string;
  requestedContractType: string;
  executedContractType: string;
  barrier: number | null;
  tickDuration: number;
  source: "AUTOTRADE" | "SIGNAL_ONE_CLICK" | "MANUAL_EXEC";
  proposalId: string;
  contractId: string;
  transactionId: string;
  buyPrice: number;
  payout: number;
  payoutPct: number;
  entrySpot: number;
  exitSpot: number;
  exitDigit: number;
  won: boolean;
  pnl: number;
  balanceAfter: number;
  longcode: string;
}

type WsJson = Record<string, any>;

const DERIV_WS_ENDPOINTS = [
  "wss://ws.derivws.com/websockets/v3",
  "wss://green.derivws.com/websockets/v3",
  "wss://blue.derivws.com/websockets/v3",
  "wss://ws.binaryws.com/websockets/v3",
];

export function sanitizeDerivAppId(rawAppId?: string): {
  appId: string;
  wasAutoCorrected: boolean;
} {
  const trimmed = (rawAppId ?? "").trim();
  if (!trimmed) {
    return { appId: "1089", wasAutoCorrected: false };
  }
  //Deriv App IDs are numeric integers (e.g. 1089, 16929, 62451).
  // If user accidentally pasted their login ID (CR12345 / VRTC12345) or URL into App ID, fallback to 1089
  if (/^\d{1,10}$/.test(trimmed)) {
    return { appId: trimmed, wasAutoCorrected: false };
  }
  return { appId: "1089", wasAutoCorrected: true };
}

class BrowserDerivWsSession {
  private ws: WebSocket;
  private reqCounter = 1;
  private pending = new Map<
    number,
    {
      resolve: (msg: WsJson) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private streamListeners = new Set<(msg: WsJson) => void>();
  public readonly endpoint: string;
  public readonly appId: string;
  public readonly latencyMs: number;

  private constructor(
    ws: WebSocket,
    endpoint: string,
    appId: string,
    latencyMs: number
  ) {
    this.ws = ws;
    this.endpoint = endpoint;
    this.appId = appId;
    this.latencyMs = latencyMs;

    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WsJson;
        if (typeof msg.req_id === "number" && this.pending.has(msg.req_id)) {
          const entry = this.pending.get(msg.req_id)!;
          this.pending.delete(msg.req_id);
          clearTimeout(entry.timer);
          if (msg.error) {
            const code = msg.error.code ? `[${msg.error.code}] ` : "";
            const err = new Error(
              `${code}${msg.error.message || "Deriv API error"}`
            );
            (err as any).derivCode = msg.error.code;
            entry.reject(err);
          } else {
            entry.resolve(msg);
          }
        }
        for (const listener of this.streamListeners) {
          listener(msg);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    this.ws.onclose = () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Deriv WebSocket closed before response"));
      }
      this.pending.clear();
    };
  }

  private static openSingleEndpoint(
    endpoint: string,
    appId: string,
    timeoutMs: number = 8000
  ): Promise<BrowserDerivWsSession> {
    return new Promise((resolve, reject) => {
      const start = performance.now();
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(
          `${endpoint}?app_id=${encodeURIComponent(appId)}`
        );
      } catch (e) {
        reject(
          e instanceof Error ? e : new Error("Invalid WebSocket URL")
        );
        return;
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`Timeout connecting to ${endpoint}`));
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const latencyMs = Math.max(8, Math.round(performance.now() - start));
        resolve(new BrowserDerivWsSession(ws, endpoint, appId, latencyMs));
      };

      ws.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`WebSocket handshake failed on ${endpoint}`));
      };
    });
  }

  static async connectWithFailover(
    rawAppId?: string
  ): Promise<BrowserDerivWsSession> {
    const { appId } = sanitizeDerivAppId(rawAppId);
    const candidateAppIds = appId === "1089" ? ["1089"] : [appId, "1089"];

    let lastErr: Error | null = null;
    for (const candidateApp of candidateAppIds) {
      for (const endpoint of DERIV_WS_ENDPOINTS) {
        try {
          const session = await BrowserDerivWsSession.openSingleEndpoint(
            endpoint,
            candidateApp,
            7500
          );
          // Verify ping or immediate readiness
          return session;
        } catch (err) {
          lastErr =
            err instanceof Error ? err : new Error("Connection failed");
        }
      }
    }

    throw (
      lastErr ||
      new Error(
        "Could not reach Deriv WebSocket servers from your browser. Check your internet/VPN connection."
      )
    );
  }

  request(payload: WsJson, timeoutMs: number = 12000): Promise<WsJson> {
    if (this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Deriv WebSocket is not open"));
    }

    const reqId = this.reqCounter++;
    const body = { ...payload, req_id: reqId };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`Deriv API request timed out (${timeoutMs}ms)`));
      }, timeoutMs);

      this.pending.set(reqId, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify(body));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(e instanceof Error ? e : new Error("WebSocket send failed"));
      }
    });
  }

  onStream(fn: (msg: WsJson) => void): () => void {
    this.streamListeners.add(fn);
    return () => {
      this.streamListeners.delete(fn);
    };
  }

  close(): void {
    try {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.close();
      }
    } catch {
      // ignore
    }
  }
}

async function authorizeBrowserSession(
  session: BrowserDerivWsSession,
  token: string,
  options: {
    strictVrtcOnly?: boolean;
    requireTradeScope?: boolean;
  } = {}
): Promise<BrowserDerivAuthInfo> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error("API token is empty. Paste your Deriv API token.");
  }

  const authRes = await session.request({ authorize: cleanToken });
  const auth = authRes.authorize;
  if (!auth || !auth.loginid) {
    throw new Error("Deriv authorize did not return an account loginid.");
  }

  const loginid = String(auth.loginid);
  const isVirtual = Boolean(auth.is_virtual);
  const isVrtcAccount =
    isVirtual || loginid.toUpperCase().startsWith("VRTC");
  const scopes: string[] = Array.isArray(auth.scopes)
    ? auth.scopes.map((s: unknown) => String(s).toLowerCase())
    : [];
  const hasTradeScope = scopes.includes("trade");

  if (options.strictVrtcOnly && !isVrtcAccount) {
    throw new Error(
      `Demo-Only Lock is enabled, but this token belongs to Live Account (${loginid}). Toggle Demo-Only Lock OFF below to connect your Live Deriv account.`
    );
  }

  if (options.requireTradeScope && !hasTradeScope) {
    throw new Error(
      `Deriv account ${loginid} authorized, but your API token only has [${scopes.join(", ")}] permission. Create a token with BOTH 'Read' and 'Trade' checked at app.deriv.com/account/api-token to place live orders.`
    );
  }

  const balRes = await session.request({ balance: 1 });
  const liveBalance = Number(balRes.balance?.balance ?? auth.balance ?? 0);
  const currency = String(
    balRes.balance?.currency ?? auth.currency ?? "USD"
  );

  return {
    loginid,
    isVirtual,
    isVrtcAccount,
    currency,
    balance: Number(liveBalance.toFixed(2)),
    scopes,
    hasTradeScope,
    email: auth.email ? String(auth.email) : undefined,
    fullname: auth.fullname ? String(auth.fullname) : undefined,
    usedAppId: session.appId,
    endpoint: session.endpoint,
    latencyMs: session.latencyMs,
  };
}

/**
 * Authenticates a Deriv Live (CR/MF) or Demo (VRTC) API token directly from the user's browser.
 * Automatically retries with App ID 1089 if a custom App ID was misconfigured (`InvalidAppID`).
 */
export async function authorizeDerivBrowserDirect(params: {
  token: string;
  appId?: string;
  strictVrtcOnly?: boolean;
}): Promise<BrowserDerivAuthInfo> {
  const { token, appId, strictVrtcOnly = false } = params;
  const { appId: sanitizedId } = sanitizeDerivAppId(appId);

  let session = await BrowserDerivWsSession.connectWithFailover(sanitizedId);
  try {
    return await authorizeBrowserSession(session, token, {
      strictVrtcOnly,
      requireTradeScope: false,
    });
  } catch (err: any) {
    // If custom App ID caused InvalidAppID on authorize, retry automatically with 1089
    if (
      sanitizedId !== "1089" &&
      (err?.derivCode === "InvalidAppID" ||
        String(err?.message || "")
          .toLowerCase()
          .includes("app_id"))
    ) {
      session.close();
      session = await BrowserDerivWsSession.connectWithFailover("1089");
      return await authorizeBrowserSession(session, token, {
        strictVrtcOnly,
        requireTradeScope: false,
      });
    }
    throw err;
  } finally {
    session.close();
  }
}

function buildBrowserProposalPayload(params: {
  symbol: string;
  contractType: string;
  barrier: number | null;
  tickDuration: number;
  stake: number;
  currency: string;
  multiplierOverride?: number;
}): {
  payload: WsJson;
  executedContractType: string;
  requiresTimedSell: boolean;
} {
  const {
    symbol,
    contractType,
    barrier,
    tickDuration,
    stake,
    currency,
    multiplierOverride,
  } = params;

  const cleanStake = Number(Math.max(0.35, stake).toFixed(2));
  const clampedTicks = Math.max(1, Math.min(10, Math.round(tickDuration || 1)));
  const isBoomCrash =
    symbol.startsWith("BOOM") || symbol.startsWith("CRASH");

  if (contractType === "ACCU") {
    const growthPct = Math.max(1, Math.min(5, Math.round(barrier ?? 3)));
    const growthRate = Number((growthPct / 100).toFixed(2));
    const takeProfit = Number(Math.max(0.15, cleanStake * 0.35).toFixed(2));
    return {
      executedContractType: "ACCU",
      requiresTimedSell: true,
      payload: {
        proposal: 1,
        amount: cleanStake,
        basis: "stake",
        contract_type: "ACCU",
        currency,
        symbol,
        growth_rate: growthRate,
        limit_order: {
          take_profit: takeProfit,
        },
      },
    };
  }

  if (isBoomCrash && (contractType === "CALL" || contractType === "PUT")) {
    const multType = contractType === "CALL" ? "MULTUP" : "MULTDOWN";
    const multVal = multiplierOverride ?? 100;
    return {
      executedContractType: multType,
      requiresTimedSell: true,
      payload: {
        proposal: 1,
        amount: cleanStake,
        basis: "stake",
        contract_type: multType,
        currency,
        symbol,
        multiplier: multVal,
        limit_order: {
          take_profit: Number(Math.max(0.2, cleanStake * 0.45).toFixed(2)),
          stop_loss: Number(Math.max(0.2, cleanStake * 0.95).toFixed(2)),
        },
      },
    };
  }

  if (
    contractType === "DIGITOVER" ||
    contractType === "DIGITUNDER" ||
    contractType === "DIGITDIFF" ||
    contractType === "DIGITMATCH"
  ) {
    const digitBarrier = Math.max(
      0,
      Math.min(
        9,
        Math.round(
          barrier ??
            (contractType === "DIGITOVER"
              ? 2
              : contractType === "DIGITUNDER"
              ? 7
              : 4)
        )
      )
    );
    return {
      executedContractType: contractType,
      requiresTimedSell: false,
      payload: {
        proposal: 1,
        amount: cleanStake,
        basis: "stake",
        contract_type: contractType,
        currency,
        duration: clampedTicks,
        duration_unit: "t",
        symbol,
        barrier: String(digitBarrier),
      },
    };
  }

  return {
    executedContractType: contractType,
    requiresTimedSell: false,
    payload: {
      proposal: 1,
      amount: cleanStake,
      basis: "stake",
      contract_type: contractType,
      currency,
      duration: clampedTicks,
      duration_unit: "t",
      symbol,
    },
  };
}

async function requestBrowserProposalWithFallback(
  session: BrowserDerivWsSession,
  order: {
    symbol: string;
    contractType: string;
    barrier: number | null;
    tickDuration: number;
    stake: number;
  },
  currency: string
) {
  const built = buildBrowserProposalPayload({
    ...order,
    currency,
  });

  try {
    const res = await session.request(built.payload);
    return {
      proposal: res.proposal,
      executedContractType: built.executedContractType,
      requiresTimedSell: built.requiresTimedSell,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);

    if (
      (order.contractType === "CALL" || order.contractType === "PUT") &&
      !order.symbol.startsWith("BOOM") &&
      !order.symbol.startsWith("CRASH") &&
      order.tickDuration < 5
    ) {
      const retry5t = buildBrowserProposalPayload({
        ...order,
        tickDuration: 5,
        currency,
      });
      const res = await session.request(retry5t.payload);
      return {
        proposal: res.proposal,
        executedContractType: retry5t.executedContractType,
        requiresTimedSell: retry5t.requiresTimedSell,
      };
    }

    if (
      (built.executedContractType === "MULTUP" ||
        built.executedContractType === "MULTDOWN") &&
      msg.toLowerCase().includes("multiplier")
    ) {
      const cf = await session.request({
        contracts_for: order.symbol,
        currency,
      });
      const multEntry = (cf.contracts_for?.available || []).find(
        (c: WsJson) => c.contract_type === built.executedContractType
      );
      const validMult = Number(multEntry?.multiplier_range?.[0] ?? 200);
      const retryMult = buildBrowserProposalPayload({
        ...order,
        currency,
        multiplierOverride: validMult,
      });
      const res = await session.request(retryMult.payload);
      return {
        proposal: res.proposal,
        executedContractType: retryMult.executedContractType,
        requiresTimedSell: retryMult.requiresTimedSell,
      };
    }

    throw err;
  }
}

/**
 * Browser-Direct Dry-Run Proposal Test (`authorize -> balance -> proposal`, NO `buy`).
 */
export async function dryRunBrowserDerivProposal(params: {
  token: string;
  appId?: string;
  strictVrtcOnly?: boolean;
  symbol?: string;
  contractType?: string;
  barrier?: number | null;
  tickDuration?: number;
  stake?: number;
}): Promise<BrowserDryRunReceipt> {
  const {
    token,
    appId,
    strictVrtcOnly = false,
    symbol = "R_100",
    contractType = "DIGITOVER",
    barrier = 2,
    tickDuration = 1,
    stake = 1.0,
  } = params;

  const session = await BrowserDerivWsSession.connectWithFailover(appId);
  try {
    const auth = await authorizeBrowserSession(session, token, {
      strictVrtcOnly,
      requireTradeScope: false,
    });

    const { proposal, executedContractType } =
      await requestBrowserProposalWithFallback(
        session,
        { symbol, contractType, barrier, tickDuration, stake },
        auth.currency
      );

    const askPrice = Number(proposal.ask_price ?? stake);
    const payout = Number(proposal.payout ?? askPrice * 1.4);
    const payoutPct =
      askPrice > 0
        ? Number((((payout - askPrice) / askPrice) * 100).toFixed(1))
        : 0;

    return {
      auth,
      proposalId: String(proposal.id),
      symbol,
      contractType: executedContractType,
      askPrice: Number(askPrice.toFixed(2)),
      payout: Number(payout.toFixed(2)),
      payoutPct,
      spot: Number(proposal.spot ?? 0),
      longcode: String(proposal.longcode ?? ""),
    };
  } finally {
    session.close();
  }
}

async function awaitBrowserContractSettlement(params: {
  session: BrowserDerivWsSession;
  contractId: string;
  requiresTimedSell: boolean;
  targetTicks: number;
  timeoutMs?: number;
}): Promise<WsJson> {
  const {
    session,
    contractId,
    requiresTimedSell,
    targetTicks,
    timeoutMs = 25000,
  } = params;

  return new Promise((resolve, reject) => {
    let settled = false;
    let subId: string | null = null;
    let tickUpdates = 0;
    let sellSent = false;
    let latestPoc: WsJson | null = null;

    const cleanup = (
      unsub: () => void,
      timer: ReturnType<typeof setTimeout>
    ) => {
      clearTimeout(timer);
      unsub();
      if (subId) {
        session.request({ forget: subId }, 3000).catch(() => {});
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      if (latestPoc) {
        resolve(latestPoc);
      } else {
        reject(
          new Error(`Timed out awaiting settlement for contract #${contractId}`)
        );
      }
    }, timeoutMs);

    const unsub = session.onStream((msg) => {
      if (settled) return;
      if (msg.msg_type !== "proposal_open_contract") return;
      const poc = msg.proposal_open_contract;
      if (!poc || String(poc.contract_id) !== String(contractId)) return;

      if (msg.subscription?.id) {
        subId = String(msg.subscription.id);
      }
      latestPoc = poc;
      tickUpdates += 1;

      if (poc.is_sold === 1 || poc.status === "won" || poc.status === "lost") {
        settled = true;
        cleanup(unsub, timer);
        resolve(poc);
        return;
      }

      const tickCount = Number(poc.tick_count || tickUpdates);
      if (
        requiresTimedSell &&
        !sellSent &&
        tickCount >= Math.max(2, targetTicks) &&
        poc.is_valid_to_sell === 1
      ) {
        sellSent = true;
        session
          .request({ sell: Number(contractId), price: 0 }, 8000)
          .catch(() => {});
      }
    });

    session
      .request(
        {
          proposal_open_contract: 1,
          contract_id: Number(contractId),
          subscribe: 1,
        },
        10000
      )
      .then((initialRes) => {
        if (settled) return;
        const poc = initialRes.proposal_open_contract;
        if (initialRes.subscription?.id) {
          subId = String(initialRes.subscription.id);
        }
        if (
          poc &&
          (poc.is_sold === 1 || poc.status === "won" || poc.status === "lost")
        ) {
          settled = true;
          cleanup(unsub, timer);
          resolve(poc);
        }
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        cleanup(unsub, timer);
        reject(err);
      });
  });
}

/**
 * Full Browser-Direct Deriv Live Order Execution Pipeline:
 * `authorize` -> `balance` -> `proposal` -> `buy` -> `proposal_open_contract` -> `balance`
 */
export async function executeBrowserDerivOrdersBatch(params: {
  token: string;
  appId?: string;
  strictVrtcOnly?: boolean;
  orders: BrowserLiveOrderSpec[];
}): Promise<{
  auth: BrowserDerivAuthInfo;
  finalBalance: number;
  settlements: BrowserLiveOrderSettlement[];
}> {
  const { token, appId, strictVrtcOnly = false, orders } = params;
  const session = await BrowserDerivWsSession.connectWithFailover(appId);

  try {
    const auth = await authorizeBrowserSession(session, token, {
      strictVrtcOnly,
      requireTradeScope: true,
    });

    let currentBalance = auth.balance;
    const settlements: BrowserLiveOrderSettlement[] = [];

    for (const order of orders) {
      if (currentBalance < order.stake) {
        throw new Error(
          `Insufficient Deriv (${auth.loginid}) balance: ${currentBalance.toFixed(
            2
          )} ${auth.currency} < stake ${order.stake.toFixed(2)}`
        );
      }

      const { proposal, executedContractType, requiresTimedSell } =
        await requestBrowserProposalWithFallback(session, order, auth.currency);

      const proposalId = String(proposal.id);
      const askPrice = Number(proposal.ask_price ?? order.stake);
      const quotedPayout = Number(proposal.payout ?? askPrice * 1.85);
      const maxAcceptPrice = Number((askPrice * 1.05).toFixed(2));

      const buyRes = await session.request(
        {
          buy: proposalId,
          price: maxAcceptPrice,
        },
        12000
      );

      const buyData = buyRes.buy;
      if (!buyData || !buyData.contract_id) {
        throw new Error("Deriv buy response did not return a contract_id");
      }

      const contractId = String(buyData.contract_id);
      const transactionId = String(buyData.transaction_id ?? "");
      const buyPrice = Number(buyData.buy_price ?? askPrice);
      if (typeof buyData.balance_after === "number") {
        currentBalance = Number(buyData.balance_after.toFixed(2));
      }

      const poc = await awaitBrowserContractSettlement({
        session,
        contractId,
        requiresTimedSell,
        targetTicks: order.tickDuration,
      });

      const pipSize = SYMBOL_MAP[order.symbol]?.pipSize ?? 2;
      const entrySpot = Number(
        poc.entry_tick ?? poc.entry_spot ?? proposal.spot ?? 0
      );
      const exitSpot = Number(
        poc.exit_tick ?? poc.current_spot ?? entrySpot
      );
      const exitDigit = extractLastDigit(exitSpot, pipSize);

      const rawProfit =
        poc.profit !== undefined
          ? Number(poc.profit)
          : poc.sell_price !== undefined
          ? Number(poc.sell_price) - buyPrice
          : 0;
      const pnl = Number(rawProfit.toFixed(2));
      const won = poc.status === "won" || pnl > 0;
      const effectivePayoutPct =
        buyPrice > 0
          ? Number(
              (
                ((Math.max(quotedPayout, buyPrice + Math.max(0, pnl)) -
                  buyPrice) /
                  buyPrice) *
                100
              ).toFixed(1)
            )
          : 0;

      const postBalRes = await session.request({ balance: 1 });
      if (postBalRes.balance?.balance !== undefined) {
        currentBalance = Number(Number(postBalRes.balance.balance).toFixed(2));
      }

      settlements.push({
        queueIdx: order.queueIdx,
        botCode: order.botCode,
        symbol: order.symbol,
        requestedContractType: order.contractType,
        executedContractType,
        barrier: order.barrier,
        tickDuration: order.tickDuration,
        source: order.source,
        proposalId,
        contractId,
        transactionId,
        buyPrice: Number(buyPrice.toFixed(2)),
        payout: Number(quotedPayout.toFixed(2)),
        payoutPct: effectivePayoutPct,
        entrySpot: Number(entrySpot.toFixed(pipSize)),
        exitSpot: Number(exitSpot.toFixed(pipSize)),
        exitDigit,
        won,
        pnl,
        balanceAfter: currentBalance,
        longcode: String(buyData.longcode ?? proposal.longcode ?? ""),
      });
    }

    return {
      auth,
      finalBalance: currentBalance,
      settlements,
    };
  } finally {
    session.close();
  }
}
