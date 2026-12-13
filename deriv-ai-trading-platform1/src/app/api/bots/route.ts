import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  derivBots,
  riskStrategies,
  tradingAccounts,
  aiCalibrations,
  type DerivBotRow,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { calibrateBotWithWalkForward } from "@/lib/quant-engine";
import { asc, desc, eq, inArray } from "drizzle-orm";

export const dynamic = "force-dynamic";

async function autoCalibrateBotsList(
  targets: DerivBotRow[],
  ticksAnalyzed: number = 1500
) {
  if (targets.length === 0) return null;

  let sumBeforeWr = 0;
  let sumAfterWr = 0;
  let sumBeforeSharpe = 0;
  let sumAfterSharpe = 0;
  let sumSurvival = 0;

  const representative = calibrateBotWithWalkForward(
    targets[0],
    ticksAnalyzed
  );

  for (let i = 0; i < targets.length; i++) {
    const bot = targets[i];
    const outcome =
      i === 0
        ? representative
        : calibrateBotWithWalkForward(bot, ticksAnalyzed);

    sumBeforeWr += outcome.beforeWinRate;
    sumAfterWr += outcome.afterWinRate;
    sumBeforeSharpe += outcome.beforeSharpe;
    sumAfterSharpe += outcome.afterSharpe;
    sumSurvival += outcome.monteCarloSurvivalPct;

    const updatedAiParams = {
      ...bot.aiParameters,
      calibrationGeneration:
        (bot.aiParameters?.calibrationGeneration ?? 1) + 1,
    };

    await db
      .update(derivBots)
      .set({
        winRate: outcome.afterWinRate,
        sharpeScore: outcome.afterSharpe,
        aiConfidence: outcome.newAiConfidence,
        barrierPrediction: outcome.optimalBarrier,
        tickDuration: outcome.optimalTickDuration,
        martingaleMultiplier: outcome.optimalMultiplier,
        entryThreshold: outcome.optimalEntryThreshold,
        autoCalibratedCount: (bot.autoCalibratedCount ?? 0) + 1,
        volatilityRegime:
          outcome.regimeDetected === "EXTREME_SPIKE" ? "HIGH" : "NORMAL",
        aiParameters: updatedAiParams,
        lastCalibratedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(derivBots.id, bot.id));
  }

  const n = targets.length;
  const avgBeforeWr = Number((sumBeforeWr / n).toFixed(1));
  const avgAfterWr = Number((sumAfterWr / n).toFixed(1));
  const avgBeforeSharpe = Number((sumBeforeSharpe / n).toFixed(2));
  const avgAfterSharpe = Number((sumAfterSharpe / n).toFixed(2));
  const avgSurvival = Number((sumSurvival / n).toFixed(1));

  const codesLabel =
    n === 60
      ? "All 60 Armed Bots"
      : n <= 4
      ? targets.map((t) => t.botCode).join(", ")
      : `${n} Selected Armed Bots`;
  const summaryNotes =
    n === 1
      ? `[AUTO_ON_ARM] ${targets[0].botCode} armed & auto-calibrated: ${representative.summaryNotes}`
      : `[AUTO_ON_ARM] Armed & auto-calibrated ${codesLabel} over ${ticksAnalyzed}t. Avg WR ${avgBeforeWr}% → ${avgAfterWr}%, Sharpe ${avgBeforeSharpe} → ${avgAfterSharpe}.`;

  const [calRow] = await db
    .insert(aiCalibrations)
    .values({
      targetScope: n === 60 ? "ALL_60_BOTS" : "SELECTED_ARMED",
      triggerType: "AUTO_ON_ARM",
      botCode: n === 1 ? targets[0].botCode : null,
      category: n === 1 ? targets[0].category : n === 60 ? "ALL" : "ARMED_SELECTION",
      symbol: n === 1 ? targets[0].symbol : "MULTI_SYNTHETIC",
      regimeDetected: representative.regimeDetected,
      ticksAnalyzed,
      botsCalibratedCount: n,
      beforeWinRate: avgBeforeWr,
      afterWinRate: avgAfterWr,
      beforeSharpe: avgBeforeSharpe,
      afterSharpe: avgAfterSharpe,
      optimalBarrier: representative.optimalBarrier,
      optimalTickDuration: representative.optimalTickDuration,
      optimalMultiplier: representative.optimalMultiplier,
      optimalEntryThreshold: representative.optimalEntryThreshold,
      monteCarloSurvivalPct: avgSurvival,
      lossCurve: representative.lossCurve,
      summaryNotes,
      applied: true,
    })
    .returning();

  return calRow;
}

export async function GET() {
  try {
    await ensureSeeded();
    const bots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));
    return NextResponse.json({ bots });
  } catch (error) {
    console.error("GET /api/bots error:", error);
    return NextResponse.json({ error: "Failed to load bots" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const [risk] = await db.select().from(riskStrategies).limit(1);
    const [account] = await db.select().from(tradingAccounts).limit(1);
    const allBots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));

    // Ensure risk concurrency is always open for all 60 bots
    if (risk && risk.maxConcurrentBots < 60) {
      await db
        .update(riskStrategies)
        .set({ maxConcurrentBots: 60, updatedAt: new Date() })
        .where(eq(riskStrategies.id, risk.id));
    }

    let autoCalibrated = null;

    // Fleet-wide & Selection batch operations (Unlimited: up to all 60 bots)
    if (body.batchAction) {
      const action = body.batchAction as string;

      if (action === "PAUSE_ALL") {
        await db
          .update(derivBots)
          .set({ status: "IDLE", updatedAt: new Date() });
      } else if (action === "RESET_RECOVERY_STEPS") {
        await db
          .update(derivBots)
          .set({ currentStep: 0, updatedAt: new Date() });
      } else if (
        action === "SET_AUTO_CALIBRATE_SELECTED" &&
        Array.isArray(body.botCodes)
      ) {
        const codes = body.botCodes as string[];
        const enabled = body.enabled !== false;
        if (body.exclusive === true) {
          await db
            .update(derivBots)
            .set({ autoCalibrate: false, updatedAt: new Date() });
        }
        if (codes.length > 0) {
          await db
            .update(derivBots)
            .set({ autoCalibrate: enabled, updatedAt: new Date() })
            .where(inArray(derivBots.botCode, codes));
        }
      } else if (
        action === "ARM_AND_CALIBRATE_SELECTED" &&
        Array.isArray(body.botCodes)
      ) {
        const codesToArm = body.botCodes as string[];

        if (codesToArm.length > 0) {
          if (account?.killSwitchActive) {
            await db
              .update(tradingAccounts)
              .set({ killSwitchActive: false, updatedAt: new Date() })
              .where(eq(tradingAccounts.id, account.id));
          }

          if (body.exclusiveAutoCal === true) {
            await db
              .update(derivBots)
              .set({ autoCalibrate: false, updatedAt: new Date() });
          }

          await db
            .update(derivBots)
            .set({
              status: "RUNNING",
              autoCalibrate: true,
              updatedAt: new Date(),
            })
            .where(inArray(derivBots.botCode, codesToArm));

          const armedTargets = allBots.filter((b) =>
            codesToArm.includes(b.botCode)
          );
          autoCalibrated = await autoCalibrateBotsList(armedTargets, 1500);
        }
      } else if (action === "START_ALL_60") {
        if (account?.killSwitchActive) {
          await db
            .update(tradingAccounts)
            .set({ killSwitchActive: false, updatedAt: new Date() })
            .where(eq(tradingAccounts.id, account.id));
        }

        // Arm all 60 bots and enable autoCalibrate across all 60
        await db
          .update(derivBots)
          .set({
            status: "RUNNING",
            autoCalibrate: true,
            updatedAt: new Date(),
          });

        if (account?.autoCalibrateArmed && account?.autoCalibrateOnArm) {
          autoCalibrated = await autoCalibrateBotsList(allBots, 1500);
        }
      } else if (action === "START_TOP_AI") {
        const countToDeploy = Math.min(
          60,
          Math.max(1, Number(body.count ?? 60))
        );
        await db
          .update(derivBots)
          .set({ status: "IDLE", updatedAt: new Date() });

        const topBots = [...allBots]
          .sort((a, b) => b.aiConfidence - a.aiConfidence)
          .slice(0, countToDeploy);
        const topCodes = topBots.map((b) => b.botCode);

        if (topCodes.length > 0) {
          await db
            .update(derivBots)
            .set({ status: "RUNNING", updatedAt: new Date() })
            .where(inArray(derivBots.botCode, topCodes));

          if (account?.autoCalibrateArmed && account?.autoCalibrateOnArm) {
            const toCal = topBots.filter((b) => b.autoCalibrate);
            if (toCal.length > 0) {
              autoCalibrated = await autoCalibrateBotsList(toCal, 1500);
            }
          }
        }
      } else if (action === "START_CATEGORY" && body.category) {
        const categoryBots = allBots.filter(
          (b) => b.category === body.category && b.status !== "RUNNING"
        );
        const categoryCodes = categoryBots.map((b) => b.botCode);

        if (categoryCodes.length > 0) {
          await db
            .update(derivBots)
            .set({ status: "RUNNING", updatedAt: new Date() })
            .where(inArray(derivBots.botCode, categoryCodes));

          if (account?.autoCalibrateArmed && account?.autoCalibrateOnArm) {
            const toCal = categoryBots.filter((b) => b.autoCalibrate);
            if (toCal.length > 0) {
              autoCalibrated = await autoCalibrateBotsList(toCal, 1500);
            }
          }
        }
      } else if (action === "START_SELECTED" && Array.isArray(body.botCodes)) {
        const codes = body.botCodes as string[];
        if (codes.length > 0) {
          await db
            .update(derivBots)
            .set({ status: "RUNNING", updatedAt: new Date() })
            .where(inArray(derivBots.botCode, codes));
        }
      }

      const bots = await db
        .select()
        .from(derivBots)
        .orderBy(asc(derivBots.slotNumber));
      const [updatedRisk] = await db.select().from(riskStrategies).limit(1);
      const calibrations = await db
        .select()
        .from(aiCalibrations)
        .orderBy(desc(aiCalibrations.id))
        .limit(12);

      return NextResponse.json({
        bots,
        risk: updatedRisk,
        autoCalibrated,
        calibrations,
      });
    }

    // Single bot update — unlimited arming (no concurrency cap blocking)
    const botCode = body.botCode as string | undefined;
    if (!botCode) {
      return NextResponse.json(
        { error: "botCode or batchAction is required" },
        { status: 400 }
      );
    }

    const target = allBots.find((b) => b.botCode === botCode);
    if (!target) {
      return NextResponse.json({ error: "Bot not found" }, { status: 404 });
    }

    const isArmingNow =
      body.status === "RUNNING" && target.status !== "RUNNING";

    if (isArmingNow && account?.killSwitchActive) {
      await db
        .update(tradingAccounts)
        .set({ killSwitchActive: false, updatedAt: new Date() })
        .where(eq(tradingAccounts.id, account.id));
    }

    const updates: Partial<typeof derivBots.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (typeof body.status === "string") updates.status = body.status;
    if (typeof body.autoCalibrate === "boolean") {
      updates.autoCalibrate = body.autoCalibrate;
    }
    if (typeof body.name === "string" && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (typeof body.symbol === "string") updates.symbol = body.symbol;
    if (typeof body.contractType === "string") {
      updates.contractType = body.contractType;
    }
    if (body.barrierPrediction !== undefined) {
      updates.barrierPrediction =
        body.barrierPrediction === null ? null : Number(body.barrierPrediction);
    }
    if (typeof body.tickDuration === "number" && Number.isFinite(body.tickDuration)) {
      updates.tickDuration = Math.max(1, Math.round(body.tickDuration));
    }
    if (typeof body.baseStake === "number" && Number.isFinite(body.baseStake)) {
      updates.baseStake = Math.max(0.35, Number(body.baseStake.toFixed(2)));
    }
    if (typeof body.stakingMethod === "string") {
      updates.stakingMethod = body.stakingMethod;
    }
    if (
      typeof body.martingaleMultiplier === "number" &&
      Number.isFinite(body.martingaleMultiplier)
    ) {
      updates.martingaleMultiplier = Math.max(
        1.0,
        Number(body.martingaleMultiplier.toFixed(2))
      );
    }
    if (
      typeof body.entryThreshold === "number" &&
      Number.isFinite(body.entryThreshold)
    ) {
      updates.entryThreshold = Math.max(
        0,
        Math.min(100, Number(body.entryThreshold.toFixed(1)))
      );
    }
    if (typeof body.strategySummary === "string") {
      updates.strategySummary = body.strategySummary;
    }

    const [updatedBot] = await db
      .update(derivBots)
      .set(updates)
      .where(eq(derivBots.botCode, botCode))
      .returning();

    const willAutoCalibrate =
      body.forceAutoCalibrate === true ||
      (isArmingNow &&
        account?.autoCalibrateArmed &&
        account?.autoCalibrateOnArm &&
        updatedBot.autoCalibrate);

    if (willAutoCalibrate && updatedBot) {
      autoCalibrated = await autoCalibrateBotsList([updatedBot], 1500);
    }

    const bots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));
    const calibrations = await db
      .select()
      .from(aiCalibrations)
      .orderBy(desc(aiCalibrations.id))
      .limit(12);

    return NextResponse.json({
      bots,
      autoCalibrated,
      calibrations,
    });
  } catch (error) {
    console.error("PATCH /api/bots error:", error);
    return NextResponse.json(
      { error: "Failed to update bot configuration" },
      { status: 500 }
    );
  }
}
