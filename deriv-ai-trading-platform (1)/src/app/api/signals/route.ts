import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { tradingSignals, derivBots } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { generateRankedSignals } from "@/lib/quant-engine";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSeeded();
    const signals = await db
      .select()
      .from(tradingSignals)
      .where(eq(tradingSignals.status, "ACTIVE"))
      .orderBy(desc(tradingSignals.confidence))
      .limit(14);
    return NextResponse.json({ signals });
  } catch (error) {
    console.error("GET /api/signals error:", error);
    return NextResponse.json(
      { error: "Failed to load signals" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const body = await req.json();

    if (body.action === "ROUTE_TO_BOT" && body.signalId) {
      const [signal] = await db
        .select()
        .from(tradingSignals)
        .where(eq(tradingSignals.id, Number(body.signalId)))
        .limit(1);

      if (!signal) {
        return NextResponse.json({ error: "Signal not found" }, { status: 404 });
      }

      const targetBotCode =
        (body.botCode as string) || signal.supportingBotCode;

      await db
        .update(derivBots)
        .set({
          symbol: signal.symbol,
          contractType: signal.contractType,
          barrierPrediction: signal.barrier,
          tickDuration: signal.tickDuration,
          aiConfidence: Math.max(88, signal.confidence),
          status: "RUNNING",
          autoCalibrate: true,
          updatedAt: new Date(),
        })
        .where(eq(derivBots.botCode, targetBotCode));

      const bots = await db
        .select()
        .from(derivBots)
        .orderBy(asc(derivBots.slotNumber));

      return NextResponse.json({
        bots,
        routedTo: targetBotCode,
        started: true,
      });
    }

    // Default: SCAN_FRESH
    await db
      .update(tradingSignals)
      .set({ status: "EXPIRED" })
      .where(eq(tradingSignals.status, "ACTIVE"));

    const freshCandidates = generateRankedSignals(14);
    await db.insert(tradingSignals).values(
      freshCandidates.map((c) => ({
        ...c,
        status: "ACTIVE",
      }))
    );

    const signals = await db
      .select()
      .from(tradingSignals)
      .where(eq(tradingSignals.status, "ACTIVE"))
      .orderBy(desc(tradingSignals.confidence))
      .limit(14);

    return NextResponse.json({ signals });
  } catch (error) {
    console.error("POST /api/signals error:", error);
    return NextResponse.json(
      { error: "Failed to scan or route signals" },
      { status: 500 }
    );
  }
}
