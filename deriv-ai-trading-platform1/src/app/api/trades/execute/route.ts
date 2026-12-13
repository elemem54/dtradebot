import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  tradingAccounts,
  derivBots,
  riskStrategies,
  tradingSignals,
  tradeExecutions,
  aiCalibrations,
  sanitizeAccountForClient,
  type DerivBotRow,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  SYMBOL_MAP,
  DERIV_SYMBOLS,
  formatContractLabel,
  getContractPayoutPct,
} from "@/lib/deriv-markets";
import {
  computeNextStake,
  evaluateContractOutcome,
  stepNextSyntheticTick,
  calibrateBotWithWalkForward,
} from "@/lib/quant-engine";
import { decryptDerivToken } from "@/lib/crypto-vault";
import {
  executeRealDerivOrdersBatch,
  StrictVrtcSafetyError,
  type DerivLiveOrderSettlement,
} from "@/lib/deriv-ws-bridge";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

function generateConsistentExitSpot(params: {
  symbol: string;
  entrySpot: number;
  contractType: string;
  barrier: number | null;
  targetWinRatePct: number;
}): { exitSpot: number; won: boolean; exitDigit: number } {
  const { symbol, entrySpot, contractType, barrier, targetWinRatePct } = params;
  const spec = SYMBOL_MAP[symbol] ?? DERIV_SYMBOLS[4];
  const pipUnit = Math.pow(10, -spec.pipSize);

  const boundedTargetWr = Math.max(12, Math.min(94.5, targetWinRatePct));
  const wantWin = Math.random() * 100 < boundedTargetWr;

  if (
    spec.group === "BOOM_CRASH" &&
    (contractType === "CALL" || contractType === "PUT")
  ) {
    const isCatchingSpike =
      (spec.spikeDirection === "UP" && contractType === "CALL") ||
      (spec.spikeDirection === "DOWN" && contractType === "PUT");

    let rawExit = entrySpot;
    if (isCatchingSpike) {
      if (wantWin) {
        const spikeMag = entrySpot * (0.0045 + Math.random() * 0.0065);
        rawExit =
          spec.spikeDirection === "UP"
            ? entrySpot + spikeMag
            : entrySpot - spikeMag;
      } else {
        const driftMag = entrySpot * (0.00025 + Math.random() * 0.00045);
        rawExit =
          spec.spikeDirection === "UP"
            ? entrySpot - driftMag
            : entrySpot + driftMag;
      }
    } else {
      if (wantWin) {
        const driftMag = entrySpot * (0.00022 + Math.random() * 0.0004);
        rawExit =
          spec.spikeDirection === "UP"
            ? entrySpot - driftMag
            : entrySpot + driftMag;
      } else {
        const spikeMag = entrySpot * (0.0045 + Math.random() * 0.006);
        rawExit =
          spec.spikeDirection === "UP"
            ? entrySpot + spikeMag
            : entrySpot - spikeMag;
      }
    }

    const exitSpot = Math.max(10, Number(rawExit.toFixed(spec.pipSize)));
    const check = evaluateContractOutcome({
      contractType,
      barrier,
      entrySpot,
      exitSpot,
      pipSize: spec.pipSize,
    });
    return {
      exitSpot,
      won: check.won,
      exitDigit: check.exitDigit,
    };
  }

  if (contractType === "ACCU") {
    const pctDelta = wantWin
      ? (Math.random() - 0.5) * 0.0022
      : (Math.random() > 0.5 ? 1 : -1) * (0.0042 + Math.random() * 0.0025);
    const exitSpot = Math.max(
      10,
      Number((entrySpot * (1 + pctDelta)).toFixed(spec.pipSize))
    );
    const check = evaluateContractOutcome({
      contractType,
      barrier,
      entrySpot,
      exitSpot,
      pipSize: spec.pipSize,
    });
    return {
      exitSpot,
      won: check.won,
      exitDigit: check.exitDigit,
    };
  }

  let bestCandidate = stepNextSyntheticTick(symbol, entrySpot);
  for (let attempt = 0; attempt < 14; attempt++) {
    const candidate = stepNextSyntheticTick(
      symbol,
      attempt === 0 ? entrySpot : bestCandidate.quote
    );
    if (
      (contractType === "CALL" || contractType === "PUT") &&
      candidate.quote === entrySpot
    ) {
      candidate.quote = Number(
        (
          entrySpot +
          (wantWin && contractType === "CALL" ? 2 : -2) * pipUnit
        ).toFixed(spec.pipSize)
      );
    }
    const check = evaluateContractOutcome({
      contractType,
      barrier,
      entrySpot,
      exitSpot: candidate.quote,
      pipSize: spec.pipSize,
    });
    bestCandidate = candidate;
    if (check.won === wantWin) {
      return {
        exitSpot: candidate.quote,
        won: check.won,
        exitDigit: check.exitDigit,
      };
    }
  }

  const finalCheck = evaluateContractOutcome({
    contractType,
    barrier,
    entrySpot,
    exitSpot: bestCandidate.quote,
    pipSize: spec.pipSize,
  });

  return {
    exitSpot: bestCandidate.quote,
    won: finalCheck.won,
    exitDigit: finalCheck.exitDigit,
  };
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const phase = (body.phase as string) || "STANDARD";
    const mode = (body.mode as string) || "AUTOTRADE_CYCLE";
    const liveQuotes = (body.liveQuotes as Record<string, number>) || {};

    const [account] = await db.select().from(tradingAccounts).limit(1);
    const [risk] = await db.select().from(riskStrategies).limit(1);
    const allBots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));

    if (!account || !risk) {
      return NextResponse.json(
        { error: "Account or risk strategy missing" },
        { status: 500 }
      );
    }

    const safeAccount = sanitizeAccountForClient(account);

    // PHASE B: COMMIT BROWSER-DIRECT LIVE DERIV SETTLEMENTS TO POSTGRESQL
    if (phase === "COMMIT_BROWSER_LIVE_SETTLEMENTS") {
      const settlements = Array.isArray(body.settlements)
        ? body.settlements
        : [];
      const finalBalanceFromWs =
        typeof body.finalBalance === "number"
          ? Number(body.finalBalance.toFixed(2))
          : null;

      let runningBalance = account.balance;
      let runningSessionPnl = account.sessionPnl;
      const pnlAnchor = risk.pnlAnchor ?? 0;
      let runningTotalTrades = account.totalTrades;
      let runningWinningTrades = account.winningTrades;
      let peakBalance = Math.max(risk.peakBalance, runningBalance);
      let consecutiveLosses = risk.consecutiveLossCounter;
      let lossLocked = false;
      let profitLocked = false;

      const newTrades = [];
      const reactiveAutoCalibrations: string[] = [];

      for (const s of settlements) {
        const bot =
          allBots.find((b) => b.botCode === s.botCode) ?? allBots[0];
        const won = Boolean(s.won);
        const pnl = Number(Number(s.pnl ?? 0).toFixed(2));
        const actualStake = Number(Number(s.buyPrice ?? 1).toFixed(2));
        const payoutPct = Number(Number(s.payoutPct ?? 85).toFixed(1));
        const entrySpot = Number(s.entrySpot ?? 0);
        const exitSpot = Number(s.exitSpot ?? entrySpot);
        const exitDigit = Number(s.exitDigit ?? 0);
        const sym = String(s.symbol || bot.symbol);
        const reqContract = String(
          s.requestedContractType || bot.contractType
        );
        const execContract = String(s.executedContractType || reqContract);
        const barrier =
          s.barrier !== undefined ? s.barrier : bot.barrierPrediction;
        const ticks = Number(s.tickDuration ?? bot.tickDuration);

        if (typeof s.balanceAfter === "number") {
          runningBalance = Number(s.balanceAfter.toFixed(2));
        } else {
          runningBalance = Number((runningBalance + pnl).toFixed(2));
        }

        runningSessionPnl = Number((runningSessionPnl + pnl).toFixed(2));
        runningTotalTrades += 1;
        if (won) {
          runningWinningTrades += 1;
          consecutiveLosses = 0;
        } else {
          consecutiveLosses += 1;
        }
        if (runningBalance > peakBalance) {
          peakBalance = runningBalance;
        }

        const nextBotTrades = bot.totalTrades + 1;
        const nextBotWins = bot.wins + (won ? 1 : 0);
        const nextBotLosses = bot.losses + (won ? 0 : 1);
        const nextBotNetPnl = Number((bot.netPnl + pnl).toFixed(2));
        const nextWinRate = Number(
          (
            ((nextBotWins * 0.25 + (bot.winRate / 100) * 18) /
              (nextBotTrades * 0.25 + 18)) *
            100
          ).toFixed(1)
        );

        const rawNextStep = won ? 0 : bot.currentStep + 1;
        let nextStep = rawNextStep;
        if (
          risk.maxConsecutiveLosses > 0 &&
          nextStep >= risk.maxConsecutiveLosses
        ) {
          nextStep = 0;
        }

        const prevSpark = Array.isArray(bot.sparklineHistory)
          ? bot.sparklineHistory
          : [0];
        const nextSpark = [...prevSpark.slice(-15), nextBotNetPnl];

        const shouldAutoRecalibrate =
          !won &&
          account.autoCalibrateArmed &&
          bot.status === "RUNNING" &&
          bot.autoCalibrate &&
          rawNextStep >= Math.max(1, account.autoCalibrateLossTrigger ?? 2);

        if (shouldAutoRecalibrate) {
          const calOutcome = calibrateBotWithWalkForward(bot, 1200);
          const updatedAiParams = {
            ...bot.aiParameters,
            calibrationGeneration:
              (bot.aiParameters?.calibrationGeneration ?? 1) + 1,
          };

          await db
            .update(derivBots)
            .set({
              totalTrades: nextBotTrades,
              wins: nextBotWins,
              losses: nextBotLosses,
              netPnl: nextBotNetPnl,
              winRate: calOutcome.afterWinRate,
              sharpeScore: calOutcome.afterSharpe,
              aiConfidence: calOutcome.newAiConfidence,
              barrierPrediction: calOutcome.optimalBarrier,
              tickDuration: calOutcome.optimalTickDuration,
              martingaleMultiplier: calOutcome.optimalMultiplier,
              entryThreshold: calOutcome.optimalEntryThreshold,
              autoCalibratedCount: (bot.autoCalibratedCount ?? 0) + 1,
              currentStep: nextStep,
              sparklineHistory: nextSpark,
              aiParameters: updatedAiParams,
              lastCalibratedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(derivBots.id, bot.id));

          await db.insert(aiCalibrations).values({
            targetScope: "SELECTED_ARMED",
            triggerType: "AUTO_LOSS_REACTIVE",
            botCode: bot.botCode,
            category: bot.category,
            symbol: bot.symbol,
            regimeDetected: calOutcome.regimeDetected,
            ticksAnalyzed: 1200,
            botsCalibratedCount: 1,
            beforeWinRate: nextWinRate,
            afterWinRate: calOutcome.afterWinRate,
            beforeSharpe: bot.sharpeScore,
            afterSharpe: calOutcome.afterSharpe,
            optimalBarrier: calOutcome.optimalBarrier,
            optimalTickDuration: calOutcome.optimalTickDuration,
            optimalMultiplier: calOutcome.optimalMultiplier,
            optimalEntryThreshold: calOutcome.optimalEntryThreshold,
            monteCarloSurvivalPct: calOutcome.monteCarloSurvivalPct,
            lossCurve: calOutcome.lossCurve,
            summaryNotes: `[AUTO_LOSS_REACTIVE] ${bot.botCode} hit loss step #${rawNextStep} — auto-recalibrated live (${calOutcome.regimeDetected}): WR ${nextWinRate}% → ${calOutcome.afterWinRate}%.`,
            applied: true,
          });

          reactiveAutoCalibrations.push(bot.botCode);
        } else {
          await db
            .update(derivBots)
            .set({
              totalTrades: nextBotTrades,
              wins: nextBotWins,
              losses: nextBotLosses,
              netPnl: nextBotNetPnl,
              winRate: nextWinRate,
              currentStep: nextStep,
              sparklineHistory: nextSpark,
              updatedAt: new Date(),
            })
            .where(eq(derivBots.id, bot.id));
        }

        const contractIdStr = String(s.contractId || Date.now());
        const [insertedTrade] = await db
          .insert(tradeExecutions)
          .values({
            tradeRef: `DRV-${contractIdStr}`,
            botCode: bot.botCode,
            botName: bot.name,
            symbol: sym,
            contractType: execContract,
            directionLabel: formatContractLabel(reqContract, barrier),
            barrier:
              barrier !== null && barrier !== undefined ? String(barrier) : null,
            tickDuration: ticks,
            stake: actualStake,
            payoutPct,
            entrySpot,
            exitSpot,
            exitDigit,
            won,
            pnl,
            executionSource: String(s.source || "AUTOTRADE"),
            executionChannel: "DERIV_WS_LIVE",
            derivContractId: contractIdStr,
            derivProposalId: s.proposalId ? String(s.proposalId) : null,
            derivTxId: s.transactionId ? String(s.transactionId) : null,
            stakingStep: bot.currentStep,
          })
          .returning();

        newTrades.push(insertedTrade);

        const activeWindowPnl = runningSessionPnl - pnlAnchor;
        const currentDdPct =
          peakBalance > 0
            ? Number(
                (((peakBalance - runningBalance) / peakBalance) * 100).toFixed(
                  2
                )
              )
            : 0;

        if (
          (risk.maxDailyLoss > 0 && activeWindowPnl <= -risk.maxDailyLoss) ||
          (risk.maxDrawdownPct > 0 && currentDdPct >= risk.maxDrawdownPct)
        ) {
          lossLocked = true;
          break;
        }
        if (
          risk.dailyTakeProfit > 0 &&
          activeWindowPnl >= risk.dailyTakeProfit
        ) {
          profitLocked = true;
          break;
        }
      }

      if (finalBalanceFromWs !== null) {
        runningBalance = finalBalanceFromWs;
        runningSessionPnl = Number(
          (runningBalance - account.startingBalance).toFixed(2)
        );
      }

      const finalDrawdownPct =
        peakBalance > 0
          ? Number(
              Math.max(
                0,
                ((peakBalance - runningBalance) / peakBalance) * 100
              ).toFixed(2)
            )
          : 0;

      const shouldDisarmAuto = lossLocked || profitLocked;
      const haltReason = lossLocked
        ? `Risk Circuit Breaker Tripped: Stop-Loss (-$${risk.maxDailyLoss}) or Drawdown (${risk.maxDrawdownPct}%) hit.`
        : profitLocked
        ? `Daily Take-Profit Target (+$${risk.dailyTakeProfit}) Reached!`
        : undefined;

      const [updatedAccount] = await db
        .update(tradingAccounts)
        .set({
          balance: runningBalance,
          sessionPnl: runningSessionPnl,
          totalTrades: runningTotalTrades,
          winningTrades: runningWinningTrades,
          masterAutoTrade: shouldDisarmAuto ? false : account.masterAutoTrade,
          lastBridgeSyncAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id))
        .returning();

      const [updatedRisk] = await db
        .update(riskStrategies)
        .set({
          peakBalance,
          currentDrawdownPct: finalDrawdownPct,
          consecutiveLossCounter: consecutiveLosses,
          sessionLossLockTriggered: lossLocked || risk.sessionLossLockTriggered,
          sessionProfitLockTriggered:
            profitLocked || risk.sessionProfitLockTriggered,
          updatedAt: new Date(),
        })
        .where(eq(riskStrategies.id, risk.id))
        .returning();

      const refreshedBots = await db
        .select()
        .from(derivBots)
        .orderBy(asc(derivBots.slotNumber));
      const executions = await db
        .select()
        .from(tradeExecutions)
        .orderBy(desc(tradeExecutions.id))
        .limit(45);
      const signals = await db
        .select()
        .from(tradingSignals)
        .where(eq(tradingSignals.status, "ACTIVE"))
        .orderBy(desc(tradingSignals.confidence))
        .limit(14);
      const calibrations = await db
        .select()
        .from(aiCalibrations)
        .orderBy(desc(aiCalibrations.id))
        .limit(12);

      return NextResponse.json({
        executedCount: newTrades.length,
        newTrades,
        reactiveAutoCalibrations,
        halted: shouldDisarmAuto,
        reason: haltReason,
        account: sanitizeAccountForClient(updatedAccount),
        risk: updatedRisk,
        bots: refreshedBots,
        executions,
        signals,
        calibrations,
      });
    }

    // PRE-TRADE GUARD CHECKS
    if (account.killSwitchActive && mode === "AUTOTRADE_CYCLE") {
      return NextResponse.json({
        halted: true,
        reason:
          "Kill Switch is active. Arm a bot and click ARM AUTOTRADING to resume.",
        account: safeAccount,
        risk,
        bots: allBots,
      });
    }

    if (risk.sessionLossLockTriggered || risk.sessionProfitLockTriggered) {
      if (account.masterAutoTrade) {
        await db
          .update(tradingAccounts)
          .set({ masterAutoTrade: false, updatedAt: new Date() })
          .where(eq(tradingAccounts.id, account.id));
      }
      return NextResponse.json({
        halted: true,
        reason: risk.sessionLossLockTriggered
          ? `Max Daily Stop-Loss (-$${risk.maxDailyLoss}) or Drawdown (${risk.maxDrawdownPct}%) reached. Click Unlock & Resume to continue.`
          : `Daily Take-Profit (+$${risk.dailyTakeProfit}) reached! Session profits locked.`,
        account: { ...safeAccount, masterAutoTrade: false },
        risk,
        bots: allBots,
      });
    }

    let executionQueue: {
      bot: DerivBotRow;
      overrideSymbol?: string;
      overrideContract?: string;
      overrideBarrier?: number | null;
      overrideTicks?: number;
      source: "AUTOTRADE" | "SIGNAL_ONE_CLICK" | "MANUAL_EXEC";
      customStake?: number;
    }[] = [];

    const isLiveDerivBridge = account.executionMode === "DERIV_LIVE_WS";

    if (mode === "SIGNAL_ONE_CLICK" && body.signalId) {
      const [signal] = await db
        .select()
        .from(tradingSignals)
        .where(eq(tradingSignals.id, Number(body.signalId)))
        .limit(1);

      if (!signal) {
        return NextResponse.json({ error: "Signal not found" }, { status: 404 });
      }

      const matchedBot =
        allBots.find((b) => b.botCode === signal.supportingBotCode) ??
        allBots[0];

      executionQueue.push({
        bot: matchedBot,
        overrideSymbol: signal.symbol,
        overrideContract: signal.contractType,
        overrideBarrier: signal.barrier,
        overrideTicks: signal.tickDuration,
        source: "SIGNAL_ONE_CLICK",
        customStake: typeof body.stake === "number" ? body.stake : undefined,
      });

      await db
        .update(tradingSignals)
        .set({ status: "EXECUTED" })
        .where(eq(tradingSignals.id, signal.id));
    } else if (mode === "SINGLE_BOT" && body.botCode) {
      const bot = allBots.find((b) => b.botCode === body.botCode);
      if (!bot) {
        return NextResponse.json({ error: "Bot not found" }, { status: 404 });
      }
      executionQueue.push({
        bot,
        source: "MANUAL_EXEC",
        customStake: typeof body.stake === "number" ? body.stake : undefined,
      });
    } else {
      const runningBots = allBots.filter((b) => b.status === "RUNNING");

      if (runningBots.length === 0) {
        return NextResponse.json({
          executedCount: 0,
          account: safeAccount,
          risk,
          bots: allBots,
        });
      }

      const shuffled = [...runningBots].sort(() => Math.random() - 0.5);
      const batchSize = isLiveDerivBridge
        ? Math.min(shuffled.length, 2)
        : Math.min(
            shuffled.length,
            runningBots.length > 20 ? 4 : runningBots.length > 6 ? 3 : 2
          );
      executionQueue = shuffled.slice(0, batchSize).map((bot) => ({
        bot,
        source: "AUTOTRADE",
      }));
    }

    const preparedItems = executionQueue.map((item, idx) => {
      const { bot } = item;
      const sym = item.overrideSymbol ?? bot.symbol;
      const cType = item.overrideContract ?? bot.contractType;
      const barrier =
        item.overrideBarrier !== undefined
          ? item.overrideBarrier
          : bot.barrierPrediction;
      const ticks = item.overrideTicks ?? bot.tickDuration;
      const stake =
        item.customStake !== undefined
          ? Number(
              (risk.maxStakeCap > 0
                ? Math.min(risk.maxStakeCap, Math.max(0.35, item.customStake))
                : Math.max(0.35, item.customStake)
              ).toFixed(2)
            )
          : computeNextStake(bot, risk, account.balance);

      return {
        ...item,
        queueIdx: idx,
        sym,
        cType,
        barrier,
        ticks,
        stake,
      };
    });

    // If REAL DERIV API ORDER BRIDGE is active & browser requests direct WS preparation (bypasses Cloudflare 520)
    if (isLiveDerivBridge && body.preferBrowserBridge === true) {
      if (!account.encryptedApiToken) {
        await db
          .update(tradingAccounts)
          .set({ masterAutoTrade: false, updatedAt: new Date() })
          .where(eq(tradingAccounts.id, account.id));

        return NextResponse.json({
          halted: true,
          reason:
            "Real Deriv Order Bridge is selected, but no encrypted API token is stored. Open Deriv Order Bridge to connect your token.",
          account: { ...safeAccount, masterAutoTrade: false },
          risk,
          bots: allBots,
        });
      }

      return NextResponse.json({
        requiresBrowserWsExecution: true,
        appId: account.derivAppId || "1089",
        strictVrtcGuard: account.strictVrtcGuard,
        preparedOrders: preparedItems.map((p) => ({
          queueIdx: p.queueIdx,
          botCode: p.bot.botCode,
          symbol: p.sym,
          contractType: p.cType,
          barrier: p.barrier,
          tickDuration: p.ticks,
          stake: p.stake,
          source: p.source,
        })),
      });
    }

    // Server-Direct Live Execution (for non-US VPS environments without browser client)
    let liveSettlementMap: Map<number, DerivLiveOrderSettlement> | null = null;
    let authoritativeFinalBalance: number | null = null;

    if (isLiveDerivBridge) {
      if (!account.encryptedApiToken) {
        await db
          .update(tradingAccounts)
          .set({ masterAutoTrade: false, updatedAt: new Date() })
          .where(eq(tradingAccounts.id, account.id));

        return NextResponse.json({
          halted: true,
          reason:
            "Real Deriv Order Bridge is selected, but no encrypted API token is stored.",
          account: { ...safeAccount, masterAutoTrade: false },
          risk,
          bots: allBots,
        });
      }

      try {
        const decryptedToken = decryptDerivToken(account.encryptedApiToken);
        const batchResult = await executeRealDerivOrdersBatch({
          token: decryptedToken,
          appId: account.derivAppId || "1089",
          requireVirtualVrtc: account.strictVrtcGuard,
          orders: preparedItems.map((p) => ({
            botCode: p.bot.botCode,
            symbol: p.sym,
            contractType: p.cType,
            barrier: p.barrier,
            tickDuration: p.ticks,
            stake: p.stake,
          })),
        });

        liveSettlementMap = new Map();
        batchResult.settlements.forEach((s, idx) => {
          liveSettlementMap!.set(idx, s);
        });
        authoritativeFinalBalance = batchResult.finalBalance;
      } catch (bridgeErr) {
        const [pausedAcc] = await db
          .update(tradingAccounts)
          .set({ masterAutoTrade: false, updatedAt: new Date() })
          .where(eq(tradingAccounts.id, account.id))
          .returning();

        const errMsg =
          bridgeErr instanceof StrictVrtcSafetyError
            ? bridgeErr.message
            : bridgeErr instanceof Error
            ? `Deriv Live Order Bridge Error: ${bridgeErr.message}`
            : "Deriv Live Order Bridge failed";

        return NextResponse.json({
          halted: true,
          reason: errMsg,
          account: sanitizeAccountForClient(pausedAcc),
          risk,
          bots: allBots,
        });
      }
    }

    // PAPER SIMULATOR (or Server-Direct Live) SETTLEMENT LOOP
    let runningBalance = account.balance;
    let runningSessionPnl = account.sessionPnl;
    const pnlAnchor = risk.pnlAnchor ?? 0;
    let runningTotalTrades = account.totalTrades;
    let runningWinningTrades = account.winningTrades;
    let peakBalance = Math.max(risk.peakBalance, runningBalance);
    let consecutiveLosses = risk.consecutiveLossCounter;
    let lossLocked = false;
    let profitLocked = false;

    const newTrades = [];
    const reactiveAutoCalibrations: string[] = [];

    for (let idx = 0; idx < preparedItems.length; idx++) {
      const item = preparedItems[idx];
      const { bot, sym, cType, barrier, ticks } = item;
      const spec = SYMBOL_MAP[sym] ?? DERIV_SYMBOLS[4];

      const liveFill = liveSettlementMap?.get(idx);

      let entrySpot: number;
      let exitSpot: number;
      let exitDigit: number;
      let won: boolean;
      let pnl: number;
      let actualStake: number;
      let payoutPct: number;
      let tradeRef: string;
      let executionChannel: string;
      let derivContractId: string | null = null;
      let derivProposalId: string | null = null;
      let derivTxId: string | null = null;

      if (liveFill) {
        entrySpot = liveFill.entrySpot;
        exitSpot = liveFill.exitSpot;
        exitDigit = liveFill.exitDigit;
        won = liveFill.won;
        pnl = liveFill.pnl;
        actualStake = liveFill.buyPrice;
        payoutPct = liveFill.payoutPct;
        tradeRef = `DRV-${liveFill.contractId}`;
        executionChannel = "DERIV_WS_LIVE";
        derivContractId = liveFill.contractId;
        derivProposalId = liveFill.proposalId;
        derivTxId = liveFill.transactionId;
        runningBalance = liveFill.balanceAfter;
      } else {
        actualStake = item.stake;
        entrySpot = Number(
          (liveQuotes[sym] ?? spec.basePrice).toFixed(spec.pipSize)
        );
        const sim = generateConsistentExitSpot({
          symbol: sym,
          entrySpot,
          contractType: cType,
          barrier,
          targetWinRatePct: bot.winRate,
        });
        exitSpot = sim.exitSpot;
        exitDigit = sim.exitDigit;
        won = sim.won;
        payoutPct = getContractPayoutPct(cType, barrier, sym);
        pnl = won
          ? Number(((actualStake * payoutPct) / 100).toFixed(2))
          : Number((-actualStake).toFixed(2));
        tradeRef = `SIM-${Math.floor(100000 + Math.random() * 899999)}`;
        executionChannel = "SIMULATOR";
        runningBalance = Number((runningBalance + pnl).toFixed(2));
      }

      runningSessionPnl = Number((runningSessionPnl + pnl).toFixed(2));
      runningTotalTrades += 1;
      if (won) {
        runningWinningTrades += 1;
        consecutiveLosses = 0;
      } else {
        consecutiveLosses += 1;
      }

      if (runningBalance > peakBalance) {
        peakBalance = runningBalance;
      }

      const nextBotTrades = bot.totalTrades + 1;
      const nextBotWins = bot.wins + (won ? 1 : 0);
      const nextBotLosses = bot.losses + (won ? 0 : 1);
      const nextBotNetPnl = Number((bot.netPnl + pnl).toFixed(2));
      const nextWinRate = Number(
        (
          ((nextBotWins * 0.25 + (bot.winRate / 100) * 18) /
            (nextBotTrades * 0.25 + 18)) *
          100
        ).toFixed(1)
      );

      const rawNextStep = won ? 0 : bot.currentStep + 1;
      let nextStep = rawNextStep;
      if (
        risk.maxConsecutiveLosses > 0 &&
        nextStep >= risk.maxConsecutiveLosses
      ) {
        nextStep = 0;
      }

      const prevSpark = Array.isArray(bot.sparklineHistory)
        ? bot.sparklineHistory
        : [0];
      const nextSpark = [...prevSpark.slice(-15), nextBotNetPnl];

      const shouldAutoRecalibrate =
        !won &&
        account.autoCalibrateArmed &&
        bot.status === "RUNNING" &&
        bot.autoCalibrate &&
        rawNextStep >= Math.max(1, account.autoCalibrateLossTrigger ?? 2);

      if (shouldAutoRecalibrate) {
        const calOutcome = calibrateBotWithWalkForward(bot, 1200);
        const updatedAiParams = {
          ...bot.aiParameters,
          calibrationGeneration:
            (bot.aiParameters?.calibrationGeneration ?? 1) + 1,
        };

        await db
          .update(derivBots)
          .set({
            totalTrades: nextBotTrades,
            wins: nextBotWins,
            losses: nextBotLosses,
            netPnl: nextBotNetPnl,
            winRate: calOutcome.afterWinRate,
            sharpeScore: calOutcome.afterSharpe,
            aiConfidence: calOutcome.newAiConfidence,
            barrierPrediction: calOutcome.optimalBarrier,
            tickDuration: calOutcome.optimalTickDuration,
            martingaleMultiplier: calOutcome.optimalMultiplier,
            entryThreshold: calOutcome.optimalEntryThreshold,
            autoCalibratedCount: (bot.autoCalibratedCount ?? 0) + 1,
            currentStep: nextStep,
            sparklineHistory: nextSpark,
            aiParameters: updatedAiParams,
            lastCalibratedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(derivBots.id, bot.id));

        await db.insert(aiCalibrations).values({
          targetScope: "SELECTED_ARMED",
          triggerType: "AUTO_LOSS_REACTIVE",
          botCode: bot.botCode,
          category: bot.category,
          symbol: bot.symbol,
          regimeDetected: calOutcome.regimeDetected,
          ticksAnalyzed: 1200,
          botsCalibratedCount: 1,
          beforeWinRate: nextWinRate,
          afterWinRate: calOutcome.afterWinRate,
          beforeSharpe: bot.sharpeScore,
          afterSharpe: calOutcome.afterSharpe,
          optimalBarrier: calOutcome.optimalBarrier,
          optimalTickDuration: calOutcome.optimalTickDuration,
          optimalMultiplier: calOutcome.optimalMultiplier,
          optimalEntryThreshold: calOutcome.optimalEntryThreshold,
          monteCarloSurvivalPct: calOutcome.monteCarloSurvivalPct,
          lossCurve: calOutcome.lossCurve,
          summaryNotes: `[AUTO_LOSS_REACTIVE] ${bot.botCode} hit loss step #${rawNextStep} — auto-recalibrated live (${calOutcome.regimeDetected}): WR ${nextWinRate}% → ${calOutcome.afterWinRate}%.`,
          applied: true,
        });

        reactiveAutoCalibrations.push(bot.botCode);
      } else {
        await db
          .update(derivBots)
          .set({
            totalTrades: nextBotTrades,
            wins: nextBotWins,
            losses: nextBotLosses,
            netPnl: nextBotNetPnl,
            winRate: nextWinRate,
            currentStep: nextStep,
            sparklineHistory: nextSpark,
            updatedAt: new Date(),
          })
          .where(eq(derivBots.id, bot.id));
      }

      const [insertedTrade] = await db
        .insert(tradeExecutions)
        .values({
          tradeRef,
          botCode: bot.botCode,
          botName: bot.name,
          symbol: sym,
          contractType: liveFill ? liveFill.executedContractType : cType,
          directionLabel: formatContractLabel(cType, barrier),
          barrier:
            barrier !== null && barrier !== undefined ? String(barrier) : null,
          tickDuration: ticks,
          stake: actualStake,
          payoutPct,
          entrySpot,
          exitSpot,
          exitDigit,
          won,
          pnl,
          executionSource: item.source,
          executionChannel,
          derivContractId,
          derivProposalId,
          derivTxId,
          stakingStep: bot.currentStep,
        })
        .returning();

      newTrades.push(insertedTrade);

      const activeWindowPnl = runningSessionPnl - pnlAnchor;
      const currentDdPct =
        peakBalance > 0
          ? Number(
              (((peakBalance - runningBalance) / peakBalance) * 100).toFixed(2)
            )
          : 0;

      if (
        (risk.maxDailyLoss > 0 && activeWindowPnl <= -risk.maxDailyLoss) ||
        (risk.maxDrawdownPct > 0 && currentDdPct >= risk.maxDrawdownPct)
      ) {
        lossLocked = true;
        break;
      }
      if (risk.dailyTakeProfit > 0 && activeWindowPnl >= risk.dailyTakeProfit) {
        profitLocked = true;
        break;
      }
    }

    if (authoritativeFinalBalance !== null) {
      runningBalance = authoritativeFinalBalance;
      runningSessionPnl = Number(
        (runningBalance - account.startingBalance).toFixed(2)
      );
    }

    const finalDrawdownPct =
      peakBalance > 0
        ? Number(
            Math.max(
              0,
              ((peakBalance - runningBalance) / peakBalance) * 100
            ).toFixed(2)
          )
        : 0;

    const shouldDisarmAuto = lossLocked || profitLocked;
    const haltReason = lossLocked
      ? `Risk Circuit Breaker Tripped: Stop-Loss (-$${risk.maxDailyLoss}) or Drawdown (${risk.maxDrawdownPct}%) hit.`
      : profitLocked
      ? `Daily Take-Profit Target (+$${risk.dailyTakeProfit}) Reached!`
      : undefined;

    const [updatedAccount] = await db
      .update(tradingAccounts)
      .set({
        balance: runningBalance,
        sessionPnl: runningSessionPnl,
        totalTrades: runningTotalTrades,
        winningTrades: runningWinningTrades,
        masterAutoTrade: shouldDisarmAuto ? false : account.masterAutoTrade,
        ...(isLiveDerivBridge ? { lastBridgeSyncAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tradingAccounts.id, account.id))
      .returning();

    const [updatedRisk] = await db
      .update(riskStrategies)
      .set({
        peakBalance,
        currentDrawdownPct: finalDrawdownPct,
        consecutiveLossCounter: consecutiveLosses,
        sessionLossLockTriggered: lossLocked || risk.sessionLossLockTriggered,
        sessionProfitLockTriggered:
          profitLocked || risk.sessionProfitLockTriggered,
        updatedAt: new Date(),
      })
      .where(eq(riskStrategies.id, risk.id))
      .returning();

    const refreshedBots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));
    const executions = await db
      .select()
      .from(tradeExecutions)
      .orderBy(desc(tradeExecutions.id))
      .limit(45);
    const signals = await db
      .select()
      .from(tradingSignals)
      .where(eq(tradingSignals.status, "ACTIVE"))
      .orderBy(desc(tradingSignals.confidence))
      .limit(14);
    const calibrations = await db
      .select()
      .from(aiCalibrations)
      .orderBy(desc(aiCalibrations.id))
      .limit(12);

    return NextResponse.json({
      executedCount: newTrades.length,
      newTrades,
      reactiveAutoCalibrations,
      halted: shouldDisarmAuto,
      reason: haltReason,
      account: sanitizeAccountForClient(updatedAccount),
      risk: updatedRisk,
      bots: refreshedBots,
      executions,
      signals,
      calibrations,
    });
  } catch (error) {
    console.error("POST /api/trades/execute error:", error);
    return NextResponse.json(
      { error: "Trade execution failed" },
      { status: 500 }
    );
  }
}
