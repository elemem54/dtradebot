import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { derivBots, aiCalibrations } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { calibrateBotWithWalkForward } from "@/lib/quant-engine";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const scope = (body.scope as string) || "SINGLE_BOT";
    const triggerType = (body.triggerType as string) || "MANUAL";
    const ticksAnalyzed = Math.min(
      5000,
      Math.max(250, Number(body.ticksAnalyzed ?? 1500))
    );

    const allBots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));

    let targets = allBots;
    if (scope === "SINGLE_BOT" && body.botCode) {
      targets = allBots.filter((b) => b.botCode === body.botCode);
    } else if (scope === "CATEGORY_FLEET" && body.category) {
      targets = allBots.filter((b) => b.category === body.category);
    } else if (scope === "SELECTED_ARMED") {
      const requestedCodes = Array.isArray(body.botCodes)
        ? (body.botCodes as string[])
        : null;
      targets = allBots.filter(
        (b) =>
          b.status === "RUNNING" &&
          (requestedCodes && requestedCodes.length > 0
            ? requestedCodes.includes(b.botCode)
            : b.autoCalibrate)
      );
    } else if (scope === "ALL_ARMED") {
      targets = allBots.filter((b) => b.status === "RUNNING");
    }

    if (targets.length === 0) {
      return NextResponse.json(
        {
          error:
            scope === "SELECTED_ARMED" || scope === "ALL_ARMED"
              ? "No armed bots selected for auto-calibration"
              : "No matching bots found for calibration",
          skipped: true,
        },
        { status: 200 }
      );
    }

    let sumBeforeWr = 0;
    let sumAfterWr = 0;
    let sumBeforeSharpe = 0;
    let sumAfterSharpe = 0;
    let sumSurvival = 0;
    const representativeOutcome = calibrateBotWithWalkForward(
      targets[0],
      ticksAnalyzed
    );

    const isAuto = triggerType !== "MANUAL";

    for (let i = 0; i < targets.length; i++) {
      const bot = targets[i];
      const outcome =
        i === 0
          ? representativeOutcome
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
          autoCalibratedCount: isAuto
            ? (bot.autoCalibratedCount ?? 0) + 1
            : bot.autoCalibratedCount ?? 0,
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

    const prefix = isAuto ? `[${triggerType}] ` : "";
    const targetCodesLabel =
      n <= 4 ? targets.map((t) => t.botCode).join(", ") : `${n} Armed Bots`;

    const summaryText =
      scope === "SINGLE_BOT" || (scope === "SELECTED_ARMED" && n === 1)
        ? `${prefix}${targets[0].botCode}: ${representativeOutcome.summaryNotes}`
        : `${prefix}Calibrated ${
            scope === "SELECTED_ARMED"
              ? `Selected Armed (${targetCodesLabel})`
              : scope === "ALL_ARMED"
              ? `All ${n} Armed Bots`
              : scope === "ALL_60_BOTS"
              ? "Full 60-Bot Fleet"
              : `${n} ${body.category} Bots`
          } over ${ticksAnalyzed}t. Avg WR ${avgBeforeWr}% → ${avgAfterWr}%, Sharpe ${avgBeforeSharpe} → ${avgAfterSharpe}, MC Survival ${avgSurvival}%.`;

    const [insertedCalibration] = await db
      .insert(aiCalibrations)
      .values({
        targetScope: scope,
        triggerType,
        botCode: n === 1 ? targets[0].botCode : null,
        category:
          scope === "CATEGORY_FLEET"
            ? (body.category as string)
            : scope === "ALL_60_BOTS"
            ? "ALL"
            : n === 1
            ? targets[0].category
            : "ARMED_SELECTION",
        symbol: n === 1 ? targets[0].symbol : "MULTI_SYNTHETIC",
        regimeDetected: representativeOutcome.regimeDetected,
        ticksAnalyzed,
        botsCalibratedCount: n,
        beforeWinRate: avgBeforeWr,
        afterWinRate: avgAfterWr,
        beforeSharpe: avgBeforeSharpe,
        afterSharpe: avgAfterSharpe,
        optimalBarrier: representativeOutcome.optimalBarrier,
        optimalTickDuration: representativeOutcome.optimalTickDuration,
        optimalMultiplier: representativeOutcome.optimalMultiplier,
        optimalEntryThreshold: representativeOutcome.optimalEntryThreshold,
        monteCarloSurvivalPct: avgSurvival,
        lossCurve: representativeOutcome.lossCurve,
        summaryNotes: summaryText,
        applied: true,
      })
      .returning();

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
      calibration: insertedCalibration,
      calibrations,
      bots,
    });
  } catch (error) {
    console.error("POST /api/calibrate error:", error);
    return NextResponse.json(
      { error: "AI calibration failed" },
      { status: 500 }
    );
  }
}
