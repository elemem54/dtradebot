import React from "react";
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
import { DerivQuantTerminal } from "@/components/DerivQuantTerminal";

export const dynamic = "force-dynamic";

export default async function HomePage() {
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
    .limit(10);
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

  return (
    <DerivQuantTerminal
      initialData={{
        account: sanitizeAccountForClient(account),
        bots,
        risk,
        calibrations,
        signals,
        executions,
      }}
    />
  );
}
