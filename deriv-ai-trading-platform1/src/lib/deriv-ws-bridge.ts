import WebSocket from "ws";
import { SYMBOL_MAP } from "./deriv-markets";
import { extractLastDigit } from "./quant-engine";

export class StrictVrtcSafetyError extends Error {
  public readonly loginid: string;
  constructor(loginid: string, message?: string) {
    super(
      message ||
        `STRICT VRTC SAFETY GATE: Token belongs to non-virtual account (${loginid}). Verify and trade on a Virtual VRTC Demo account first before Real CR execution can be unlocked.`
    );
    this.name = "StrictVrtcSafetyError";
    this.loginid = loginid;
  }
}

export interface DerivAuthorizedSessionInfo {
  loginid: string;
  isVirtual: boolean;
  isVrtcAccount: boolean;
  currency: string;
  balance: number;
  scopes: string[];
  hasTradeScope: boolean;
  email?: string;
  fullname?: string;
  latencyMs: number;
}

export interface DerivDryRunProposalReceipt {
  auth: DerivAuthorizedSessionInfo;
  proposalId: string;
  symbol: string;
  contractType: string;
  askPrice: number;
  payout: number;
  payoutPct: number;
  spot: number;
  longcode: string;
}

export interface DerivLiveOrderRequest {
  botCode: string;
  symbol: string;
  contractType: string;
  barrier: number | null;
  tickDuration: number;
  stake: number;
}

export interface DerivLiveOrderSettlement {
  botCode: string;
  symbol: string;
  requestedContractType: string;
  executedContractType: string;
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

class DerivWsClient {
  private ws: WebSocket;
  private reqCounter = 1;
  private pending = new Map<
    number,
    {
      resolve: (msg: WsJson) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private streamListeners = new Set<(msg: WsJson) => void>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.on("message", (raw) => {
      try {
        const text = typeof raw === "string" ? raw : raw.toString("utf8");
        const msg = JSON.parse(text) as WsJson;

        if (typeof msg.req_id === "number" && this.pending.has(msg.req_id)) {
          const entry = this.pending.get(msg.req_id)!;
          this.pending.delete(msg.req_id);
          clearTimeout(entry.timer);
          if (msg.error) {
            const code = msg.error.code ? `[${msg.error.code}] ` : "";
            entry.reject(
              new Error(`${code}${msg.error.message || "Deriv API error"}`)
            );
          } else {
            entry.resolve(msg);
          }
        }

        for (const listener of this.streamListeners) {
          listener(msg);
        }
      } catch {
        // Ignore non-JSON frames
      }
    });

    this.ws.on("close", () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Deriv WebSocket closed before response"));
      }
      this.pending.clear();
    });
  }

  static async connect(
    appId: string = "1089",
    timeoutMs: number = 12000
  ): Promise<{ client: DerivWsClient; connectLatencyMs: number }> {
    const endpoint =
      process.env.DERIV_WS_ENDPOINT?.trim() ||
      "wss://ws.derivws.com/websockets/v3";
    const cleanAppId =
      appId.trim() || process.env.DERIV_APP_ID?.trim() || "1089";
    const url = `${endpoint}?app_id=${encodeURIComponent(cleanAppId)}`;

    const start = Date.now();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        reject(
          new Error(
            `Timed out connecting to Deriv WebSocket (${endpoint}). Verify outbound internet access on host.`
          )
        );
      }, timeoutMs);

      ws.once("open", () => {
        clearTimeout(timer);
        const connectLatencyMs = Math.max(1, Date.now() - start);
        resolve({ client: new DerivWsClient(ws), connectLatencyMs });
      });

      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(
          new Error(
            `Deriv WebSocket connection error: ${err.message || "Network unreachable"}`
          )
        );
      });
    });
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
        reject(
          new Error(
            `Deriv WS request timed out after ${timeoutMs}ms (req_id=${reqId})`
          )
        );
      }, timeoutMs);

      this.pending.set(reqId, { resolve, reject, timer });
      this.ws.send(JSON.stringify(body), (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(reqId);
          reject(err);
        }
      });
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
      if (
        this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING
      ) {
        this.ws.close();
      }
    } catch {
      // ignore close errors
    }
  }
}

async function authorizeAndFetchBalanceOnSession(
  client: DerivWsClient,
  token: string,
  connectLatencyMs: number,
  options: {
    requireVirtualVrtc: boolean;
    requireTradeScope: boolean;
  }
): Promise<DerivAuthorizedSessionInfo> {
  // 1. AUTHORIZE
  const authRes = await client.request({ authorize: token.trim() });
  const auth = authRes.authorize;
  if (!auth || !auth.loginid) {
    throw new Error("Deriv authorize response missing account loginid");
  }

  const loginid = String(auth.loginid);
  const isVirtual = Boolean(auth.is_virtual);
  const isVrtcAccount =
    isVirtual && loginid.toUpperCase().startsWith("VRTC");
  const scopes: string[] = Array.isArray(auth.scopes)
    ? auth.scopes.map((s: unknown) => String(s).toLowerCase())
    : [];
  const hasTradeScope = scopes.includes("trade");

  if (options.requireVirtualVrtc && !isVrtcAccount) {
    throw new StrictVrtcSafetyError(loginid);
  }

  if (options.requireTradeScope && !hasTradeScope) {
    throw new Error(
      `Deriv API token (${loginid}) is missing the 'Trade' permission scope. Create a token with Read + Trade scopes at app.deriv.com/account/api-token.`
    );
  }

  // 2. BALANCE
  const balRes = await client.request({ balance: 1 });
  const liveBalance = Number(
    balRes.balance?.balance ?? auth.balance ?? 0
  );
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
    latencyMs: connectLatencyMs,
  };
}

/**
 * Verifies a Deriv API token over live WebSocket (`authorize` -> `balance`).
 */
export async function verifyAndAuthorizeDerivToken(params: {
  token: string;
  appId?: string;
  requireVirtualVrtc?: boolean;
  requireTradeScope?: boolean;
}): Promise<DerivAuthorizedSessionInfo> {
  const {
    token,
    appId = "1089",
    requireVirtualVrtc = false,
    requireTradeScope = false,
  } = params;

  const { client, connectLatencyMs } = await DerivWsClient.connect(appId);
  try {
    return await authorizeAndFetchBalanceOnSession(
      client,
      token,
      connectLatencyMs,
      {
        requireVirtualVrtc,
        requireTradeScope,
      }
    );
  } finally {
    client.close();
  }
}

/**
 * Builds a valid Deriv WS v3 `proposal` request payload for all 60 bots.
 */
function buildProposalPayload(params: {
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

  // 1. Accumulator Options (ACCU)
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

  // 2. Boom & Crash Indices -> Deriv Multipliers (MULTUP / MULTDOWN)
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

  // 3. Digit Contracts with Barrier (DIGITOVER, DIGITUNDER, DIGITDIFF, DIGITMATCH)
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

  // 4. Digit Parity (DIGITEVEN, DIGITODD) & Directional Rise/Fall (CALL, PUT)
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

async function requestProposalWithAutoFallback(
  client: DerivWsClient,
  order: DerivLiveOrderRequest,
  currency: string
): Promise<{
  proposal: WsJson;
  executedContractType: string;
  requiresTimedSell: boolean;
}> {
  const built = buildProposalPayload({
    symbol: order.symbol,
    contractType: order.contractType,
    barrier: order.barrier,
    tickDuration: order.tickDuration,
    stake: order.stake,
    currency,
  });

  try {
    const res = await client.request(built.payload);
    return {
      proposal: res.proposal,
      executedContractType: built.executedContractType,
      requiresTimedSell: built.requiresTimedSell,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);

    // Fallback 1: If CALL/PUT rejected <5t duration on a specific Volatility/Jump index, retry at 5t
    if (
      (order.contractType === "CALL" || order.contractType === "PUT") &&
      !order.symbol.startsWith("BOOM") &&
      !order.symbol.startsWith("CRASH") &&
      order.tickDuration < 5
    ) {
      const retry5t = buildProposalPayload({
        symbol: order.symbol,
        contractType: order.contractType,
        barrier: order.barrier,
        tickDuration: 5,
        stake: order.stake,
        currency,
      });
      const res = await client.request(retry5t.payload);
      return {
        proposal: res.proposal,
        executedContractType: retry5t.executedContractType,
        requiresTimedSell: retry5t.requiresTimedSell,
      };
    }

    // Fallback 2: If Boom/Crash multiplier 100 is not in symbol's multiplier_range, query contracts_for and pick valid multiplier
    if (
      (built.executedContractType === "MULTUP" ||
        built.executedContractType === "MULTDOWN") &&
      msg.toLowerCase().includes("multiplier")
    ) {
      const cf = await client.request({
        contracts_for: order.symbol,
        currency,
      });
      const multEntry = (cf.contracts_for?.available || []).find(
        (c: WsJson) => c.contract_type === built.executedContractType
      );
      const validMult = Number(multEntry?.multiplier_range?.[0] ?? 200);
      const retryMult = buildProposalPayload({
        symbol: order.symbol,
        contractType: order.contractType,
        barrier: order.barrier,
        tickDuration: order.tickDuration,
        stake: order.stake,
        currency,
        multiplierOverride: validMult,
      });
      const res = await client.request(retryMult.payload);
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
 * Dry-run verification: executes real `authorize` -> `balance` -> `proposal` WITHOUT `buy`.
 */
export async function quoteRealDerivProposalDryRun(params: {
  token: string;
  appId?: string;
  requireVirtualVrtc: boolean;
  symbol?: string;
  contractType?: string;
  barrier?: number | null;
  tickDuration?: number;
  stake?: number;
}): Promise<DerivDryRunProposalReceipt> {
  const {
    token,
    appId = "1089",
    requireVirtualVrtc,
    symbol = "R_100",
    contractType = "DIGITOVER",
    barrier = 2,
    tickDuration = 1,
    stake = 1.0,
  } = params;

  const { client, connectLatencyMs } = await DerivWsClient.connect(appId);
  try {
    const auth = await authorizeAndFetchBalanceOnSession(
      client,
      token,
      connectLatencyMs,
      {
        requireVirtualVrtc,
        requireTradeScope: false,
      }
    );

    const { proposal, executedContractType } =
      await requestProposalWithAutoFallback(
        client,
        {
          botCode: "DRY-RUN",
          symbol,
          contractType,
          barrier,
          tickDuration,
          stake,
        },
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
    client.close();
  }
}

async function awaitContractSettlement(params: {
  client: DerivWsClient;
  contractId: number | string;
  requiresTimedSell: boolean;
  targetTicks: number;
  timeoutMs?: number;
}): Promise<WsJson> {
  const {
    client,
    contractId,
    requiresTimedSell,
    targetTicks,
    timeoutMs = 26000,
  } = params;

  return new Promise((resolve, reject) => {
    let settled = false;
    let subId: string | null = null;
    let tickUpdates = 0;
    let sellSent = false;
    let latestPoc: WsJson | null = null;

    const cleanup = (unsubscribeStream: () => void, timer: NodeJS.Timeout) => {
      clearTimeout(timer);
      unsubscribeStream();
      if (subId) {
        client.request({ forget: subId }, 3000).catch(() => {});
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unsubscribe();
      if (latestPoc) {
        resolve(latestPoc);
      } else {
        reject(
          new Error(
            `Timed out awaiting settlement for Deriv contract #${contractId}`
          )
        );
      }
    }, timeoutMs);

    const unsubscribe = client.onStream((msg) => {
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
        cleanup(unsubscribe, timer);
        resolve(poc);
        return;
      }

      // For open-ended ACCU / MULTUP / MULTDOWN contracts, close cleanly once target tick window completes
      const tickCount = Number(poc.tick_count || tickUpdates);
      if (
        requiresTimedSell &&
        !sellSent &&
        tickCount >= Math.max(2, targetTicks) &&
        poc.is_valid_to_sell === 1
      ) {
        sellSent = true;
        client
          .request({ sell: Number(contractId), price: 0 }, 8000)
          .catch(() => {});
      }
    });

    client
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
          cleanup(unsubscribe, timer);
          resolve(poc);
        }
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        cleanup(unsubscribe, timer);
        reject(err);
      });
  });
}

/**
 * Full Real Deriv API Order Execution Pipeline:
 * `authorize` -> `balance` -> `proposal` -> `buy` -> `proposal_open_contract` -> `balance`
 */
export async function executeRealDerivOrdersBatch(params: {
  token: string;
  appId?: string;
  requireVirtualVrtc: boolean;
  orders: DerivLiveOrderRequest[];
}): Promise<{
  auth: DerivAuthorizedSessionInfo;
  finalBalance: number;
  settlements: DerivLiveOrderSettlement[];
}> {
  const { token, appId = "1089", requireVirtualVrtc, orders } = params;

  const { client, connectLatencyMs } = await DerivWsClient.connect(appId);
  try {
    // STEP 1 & 2: AUTHORIZE (with strict VRTC gate) -> BALANCE
    const auth = await authorizeAndFetchBalanceOnSession(
      client,
      token,
      connectLatencyMs,
      {
        requireVirtualVrtc,
        requireTradeScope: true,
      }
    );

    let currentBalance = auth.balance;
    const settlements: DerivLiveOrderSettlement[] = [];

    for (const order of orders) {
      if (currentBalance < order.stake) {
        throw new Error(
          `Insufficient Deriv (${auth.loginid}) balance: ${currentBalance.toFixed(
            2
          )} ${auth.currency} < stake ${order.stake.toFixed(2)}`
        );
      }

      // STEP 3: PROPOSAL
      const { proposal, executedContractType, requiresTimedSell } =
        await requestProposalWithAutoFallback(client, order, auth.currency);

      const proposalId = String(proposal.id);
      const askPrice = Number(proposal.ask_price ?? order.stake);
      const quotedPayout = Number(proposal.payout ?? askPrice * 1.85);
      const maxAcceptPrice = Number((askPrice * 1.05).toFixed(2));

      // STEP 4: BUY
      const buyRes = await client.request(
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

      // STEP 5: AWAIT SETTLEMENT ON proposal_open_contract
      const poc = await awaitContractSettlement({
        client,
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

      // Refresh authoritative balance after settlement
      const postBalRes = await client.request({ balance: 1 });
      if (postBalRes.balance?.balance !== undefined) {
        currentBalance = Number(Number(postBalRes.balance.balance).toFixed(2));
      }

      settlements.push({
        botCode: order.botCode,
        symbol: order.symbol,
        requestedContractType: order.contractType,
        executedContractType,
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
    client.close();
  }
}
