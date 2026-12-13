import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  riskStrategies,
  derivBots,
  tradingAccounts,
  sanitizeAccountForClient,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { RISK_PRESETS } from "@/lib/deriv-markets";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSeeded();
    const [risk] = await db.select().from(riskStrategies).limit(1);
    return NextResponse.json({ risk });
  } catch (error) {
    console.error("GET /api/risk error:", error);
    return NextResponse.json(
      { error: "Failed to load risk strategy" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();
    const [existing] = await db.select().from(riskStrategies).limit(1);
    const [account] = await db.select().from(tradingAccounts).limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Risk strategy not initialized" },
        { status: 404 }
      );
    }

    if (body.action === "UNLOCK_CIRCUIT_BREAKER") {
      const [updated] = await db
        .update(riskStrategies)
        .set({
          sessionLossLockTriggered: false,
          sessionProfitLockTriggered: false,
          pnlAnchor: account?.sessionPnl ?? 0.0,
          peakBalance: account?.balance ?? existing.peakBalance,
          currentDrawdownPct: 0.0,
          consecutiveLossCounter: 0,
          updatedAt: new Date(),
        })
        .where(eq(riskStrategies.id, existing.id))
        .returning();

      let updatedAccount = account;
      if (body.resumeAutoTrade === true && account) {
        [updatedAccount] = await db
          .update(tradingAccounts)
          .set({
            masterAutoTrade: true,
            killSwitchActive: false,
            updatedAt: new Date(),
          })
          .where(eq(tradingAccounts.id, account.id))
          .returning();
      }

      return NextResponse.json({
        risk: updated,
        account: updatedAccount
          ? sanitizeAccountForClient(updatedAccount)
          : undefined,
      });
    }

    let updates: Partial<typeof riskStrategies.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (typeof body.presetId === "string") {
      const preset = RISK_PRESETS.find((p) => p.id === body.presetId);
      if (preset) {
        updates = {
          ...updates,
          activeProfileName: preset.id,
          maxDailyLoss: preset.maxDailyLoss,
          dailyTakeProfit: preset.dailyTakeProfit,
          maxDrawdownPct: preset.maxDrawdownPct,
          maxConcurrentBots: preset.maxConcurrentBots,
          maxConsecutiveLosses: preset.maxConsecutiveLosses,
          maxStakeCap: preset.maxStakeCap,
          globalStakingOverride: preset.globalStakingOverride,
          globalMultiplierCap: preset.globalMultiplierCap,
          cooldownSeconds: preset.cooldownSeconds,
          autoPauseHighVolatility: preset.autoPauseHighVolatility,
          sessionLossLockTriggered: false,
          sessionProfitLockTriggered: false,
          pnlAnchor: account?.sessionPnl ?? existing.pnlAnchor,
          peakBalance: account?.balance ?? existing.peakBalance,
          currentDrawdownPct: 0.0,
        };
      }
    } else {
      const isAllZeroUncapped =
        Number(body.maxDailyLoss ?? 0) <= 0 &&
        Number(body.dailyTakeProfit ?? 0) <= 0 &&
        Number(body.maxDrawdownPct ?? 0) <= 0 &&
        Number(body.maxConsecutiveLosses ?? 0) <= 0 &&
        Number(body.maxStakeCap ?? 0) <= 0 &&
        Number(body.globalMultiplierCap ?? 0) <= 0;

      updates.activeProfileName = isAllZeroUncapped
        ? "UNLIMITED_NO_CAPS"
        : (body.activeProfileName as string) || "CUSTOM_QUANT";

      if (typeof body.maxDailyLoss === "number" && Number.isFinite(body.maxDailyLoss))
        updates.maxDailyLoss = Math.max(0, body.maxDailyLoss);
      if (typeof body.dailyTakeProfit === "number" && Number.isFinite(body.dailyTakeProfit))
        updates.dailyTakeProfit = Math.max(0, body.dailyTakeProfit);
      if (typeof body.maxDrawdownPct === "number" && Number.isFinite(body.maxDrawdownPct))
        updates.maxDrawdownPct = Math.max(0, body.maxDrawdownPct);
      if (typeof body.maxConcurrentBots === "number" && Number.isFinite(body.maxConcurrentBots))
        updates.maxConcurrentBots = Math.max(1, Math.round(body.maxConcurrentBots));
      if (
        typeof body.maxConsecutiveLosses === "number" &&
        Number.isFinite(body.maxConsecutiveLosses)
      )
        updates.maxConsecutiveLosses = Math.max(
          0,
          Math.round(body.maxConsecutiveLosses)
        );
      if (typeof body.maxStakeCap === "number" && Number.isFinite(body.maxStakeCap))
        updates.maxStakeCap = Math.max(0, body.maxStakeCap);
      if (typeof body.globalStakingOverride === "string")
        updates.globalStakingOverride = body.globalStakingOverride;
      if (
        typeof body.globalMultiplierCap === "number" &&
        Number.isFinite(body.globalMultiplierCap)
      )
        updates.globalMultiplierCap = Math.max(0, body.globalMultiplierCap);
      if (typeof body.cooldownSeconds === "number" && Number.isFinite(body.cooldownSeconds))
        updates.cooldownSeconds = Math.max(0, Math.round(body.cooldownSeconds));
      if (typeof body.autoPauseHighVolatility === "boolean")
        updates.autoPauseHighVolatility = body.autoPauseHighVolatility;

      // Clear any stale lock when new guardrails are explicitly saved
      updates.sessionLossLockTriggered = false;
      updates.sessionProfitLockTriggered = false;
      if (account) {
        updates.pnlAnchor = account.sessionPnl;
        updates.peakBalance = account.balance;
        updates.currentDrawdownPct = 0.0;
      }
    }

    const [updatedRisk] = await db
      .update(riskStrategies)
      .set(updates)
      .where(eq(riskStrategies.id, existing.id))
      .returning();

    const refreshedBots = await db
      .select()
      .from(derivBots)
      .orderBy(asc(derivBots.slotNumber));

    return NextResponse.json({ risk: updatedRisk, bots: refreshedBots });
  } catch (error) {
    console.error("PATCH /api/risk error:", error);
    return NextResponse.json(
      { error: "Failed to update risk strategy" },
      { status: 500 }
    );
  }
}
