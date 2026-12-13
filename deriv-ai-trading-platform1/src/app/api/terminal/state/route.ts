import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  tradingAccounts,
  derivBots,
  riskStrategies,
  aiCalibrations,
  tradingSignals,
  tradeExecutions,
  sanitizeAccountForClient,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

async function loadSnapshot() {
  await ensureSeeded();

  const [account] = await db.select().from(tradingAccounts).limit(1);
  const bots = await db
    .select()
    .from(derivBots)
    .orderBy(asc(derivBots.slotNumber));
  const [risk] = await db.select().from(riskStrategies).limit(1);
  const calibrations = await db
    .select()
    .from(aiCalibrations)
    .orderBy(desc(aiCalibrations.id))
    .limit(12);
  const signals = await db
    .select()
    .from(tradingSignals)
    .where(eq(tradingSignals.status, "ACTIVE"))
    .orderBy(desc(tradingSignals.confidence))
    .limit(14);
  const executions = await db
    .select()
    .from(tradeExecutions)
    .orderBy(desc(tradeExecutions.id))
    .limit(45);

  return {
    account: sanitizeAccountForClient(account),
    bots,
    risk,
    calibrations,
    signals,
    executions,
  };
}

export async function GET() {
  try {
    const snapshot = await loadSnapshot();
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error("GET /api/terminal/state error:", error);
    return NextResponse.json(
      { error: "Failed to load terminal state" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const [account] = await db.select().from(tradingAccounts).limit(1);
    const [risk] = await db.select().from(riskStrategies).limit(1);

    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    if (body.action === "KILL_SWITCH") {
      await db
        .update(derivBots)
        .set({
          status: "IDLE",
          currentStep: 0,
          updatedAt: new Date(),
        });

      await db
        .update(tradingAccounts)
        .set({
          masterAutoTrade: false,
          killSwitchActive: true,
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id));

      const snapshot = await loadSnapshot();
      return NextResponse.json({
        ...snapshot,
        message:
          "EMERGENCY KILL SWITCH ACTIVATED: All 60 bots halted & recovery steps cleared.",
      });
    }

    if (body.action === "RESET_SESSION") {
      await db
        .update(tradingAccounts)
        .set({
          balance: 10000.0,
          startingBalance: 10000.0,
          sessionPnl: 0.0,
          totalTrades: 0,
          winningTrades: 0,
          killSwitchActive: false,
          masterAutoTrade: false,
          updatedAt: new Date(),
        })
        .where(eq(tradingAccounts.id, account.id));

      if (risk) {
        await db
          .update(riskStrategies)
          .set({
            sessionLossLockTriggered: false,
            sessionProfitLockTriggered: false,
            pnlAnchor: 0.0,
            consecutiveLossCounter: 0,
            peakBalance: 10000.0,
            currentDrawdownPct: 0.0,
            updatedAt: new Date(),
          })
          .where(eq(riskStrategies.id, risk.id));
      }

      await db
        .update(derivBots)
        .set({
          currentStep: 0,
          netPnl: 0,
          totalTrades: 0,
          wins: 0,
          losses: 0,
          updatedAt: new Date(),
        });

      const snapshot = await loadSnapshot();
      return NextResponse.json({
        ...snapshot,
        message:
          "Demo session equity reset to $10,000.00 and risk circuit breakers unlocked.",
      });
    }

    const updates: Partial<typeof tradingAccounts.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (typeof body.masterAutoTrade === "boolean") {
      updates.masterAutoTrade = body.masterAutoTrade;
      if (body.masterAutoTrade) {
        updates.killSwitchActive = false;

        // If arming autotrading when a previous circuit breaker or PnL threshold was hit,
        // automatically re-anchor risk limits from the current balance so autotrading runs cleanly.
        if (risk) {
          const activeWindowPnl = account.sessionPnl - (risk.pnlAnchor ?? 0);
          const needsReanchor =
            risk.sessionLossLockTriggered ||
            risk.sessionProfitLockTriggered ||
            (risk.maxDailyLoss > 0 && activeWindowPnl <= -risk.maxDailyLoss) ||
            (risk.dailyTakeProfit > 0 && activeWindowPnl >= risk.dailyTakeProfit) ||
            (risk.maxDrawdownPct > 0 &&
              risk.currentDrawdownPct >= risk.maxDrawdownPct);

          if (needsReanchor) {
            await db
              .update(riskStrategies)
              .set({
                sessionLossLockTriggered: false,
                sessionProfitLockTriggered: false,
                pnlAnchor: account.sessionPnl,
                peakBalance: account.balance,
                currentDrawdownPct: 0.0,
                consecutiveLossCounter: 0,
                updatedAt: new Date(),
              })
              .where(eq(riskStrategies.id, risk.id));
          }
        }
      }
    }

    if (typeof body.autoRouteSignals === "boolean") {
      updates.autoRouteSignals = body.autoRouteSignals;
    }
    if (typeof body.autoCalibrateArmed === "boolean") {
      updates.autoCalibrateArmed = body.autoCalibrateArmed;
    }
    if (typeof body.autoCalibrateIntervalSec === "number") {
      updates.autoCalibrateIntervalSec = Math.max(
        10,
        Math.min(300, Math.round(body.autoCalibrateIntervalSec))
      );
    }
    if (typeof body.autoCalibrateOnArm === "boolean") {
      updates.autoCalibrateOnArm = body.autoCalibrateOnArm;
    }
    if (typeof body.autoCalibrateLossTrigger === "number") {
      updates.autoCalibrateLossTrigger = Math.max(
        1,
        Math.min(8, Math.round(body.autoCalibrateLossTrigger))
      );
    }
    if (typeof body.selectedSymbol === "string") {
      updates.selectedSymbol = body.selectedSymbol;
    }
    if (typeof body.feedSource === "string") {
      updates.feedSource = body.feedSource;
    }
    if (typeof body.accountMode === "string") {
      updates.accountMode = body.accountMode;
    }
    if (typeof body.derivAppId === "string") {
      updates.derivAppId = body.derivAppId;
    }

    await db
      .update(tradingAccounts)
      .set(updates)
      .where(eq(tradingAccounts.id, account.id));

    const snapshot = await loadSnapshot();
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error("PATCH /api/terminal/state error:", error);
    return NextResponse.json(
      { error: "Failed to update terminal state" },
      { status: 500 }
    );
  }
}
