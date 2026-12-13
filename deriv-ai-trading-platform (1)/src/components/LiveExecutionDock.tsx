"use client";

import React from "react";
import type { TradeExecutionRow, TradingAccountRow } from "@/db/schema";
import { SYMBOL_MAP } from "@/lib/deriv-markets";
import { Terminal, PlayCircle, RotateCcw, Power } from "lucide-react";

interface LiveExecutionDockProps {
  executions: TradeExecutionRow[];
  account: TradingAccountRow;
  runningBotsCount: number;
  circuitLocked: boolean;
  cycleCount: number;
  cadenceMs: number;
  onChangeCadenceMs: (ms: number) => void;
  onToggleMasterAutoTrade: () => Promise<void>;
  onStepAutotradeOnce: () => Promise<void>;
  onResetSession: () => Promise<void>;
  busyAction: string | null;
}

export function LiveExecutionDock({
  executions,
  account,
  runningBotsCount,
  circuitLocked,
  cycleCount,
  cadenceMs,
  onChangeCadenceMs,
  onToggleMasterAutoTrade,
  onStepAutotradeOnce,
  onResetSession,
  busyAction,
}: LiveExecutionDockProps) {
  const winRate =
    account.totalTrades > 0
      ? ((account.winningTrades / account.totalTrades) * 100).toFixed(1)
      : "0.0";

  const isActivelyExecuting =
    account.masterAutoTrade && runningBotsCount > 0 && !circuitLocked;

  return (
    <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg overflow-hidden">
      {/* Ledger Header & Autotrading Cadence Bar */}
      <div className="px-4 py-3 border-b border-[#1E293B] bg-[#0B0F16] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#00E599]" />
            <h3 className="font-display text-xs sm:text-sm font-bold uppercase tracking-wider text-[#F1F5F9]">
              Autotrading Engine &amp; Live Contract Ledger
            </h3>
          </div>

          <span
            className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold flex items-center gap-1.5 ${
              circuitLocked
                ? "bg-[#FF444F]/15 text-[#FF444F] border border-[#FF444F]/40"
                : isActivelyExecuting
                ? "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/40"
                : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B]"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                circuitLocked
                  ? "bg-[#FF444F]"
                  : isActivelyExecuting
                  ? "bg-[#00E599] animate-pulse-fast"
                  : "bg-[#64748B]"
              }`}
            />
            {circuitLocked
              ? "CIRCUIT BREAKER LOCKED"
              : account.masterAutoTrade
              ? runningBotsCount > 0
                ? `EXECUTING (${runningBotsCount} BOTS • CYCLE #${cycleCount})`
                : "ARMED (0 BOTS ARMED)"
              : "AUTOTRADE STANDBY"}
          </span>

          <span
            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
              account.executionMode === "DERIV_LIVE_WS"
                ? "bg-[#00E599]/20 text-[#00E599] border border-[#00E599]/40"
                : "bg-[#151C28] text-[#38BDF8] border border-[#1E293B]"
            }`}
          >
            {account.executionMode === "DERIV_LIVE_WS"
              ? `LIVE WS (${account.derivLoginId || "VRTC"})`
              : "SIMULATOR"}
          </span>

          <div className="hidden md:flex items-center gap-3 text-xs font-mono tabular-nums text-[#94A3B8]">
            <span>
              Trades:{" "}
              <strong className="text-[#F1F5F9]">{account.totalTrades}</strong>
            </span>
            <span>
              Session WR:{" "}
              <strong className="text-[#00E599]">{winRate}%</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Direct Inline Autotrading Toggle */}
          <button
            onClick={onToggleMasterAutoTrade}
            disabled={busyAction !== null}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono font-bold transition ${
              isActivelyExecuting
                ? "bg-[#FF444F]/15 text-[#FF444F] border border-[#FF444F]/40 hover:bg-[#FF444F]/25"
                : "bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>
              {isActivelyExecuting ? "Pause Autotrade" : "Start Autotrade"}
            </span>
          </button>

          {/* Cadence Speed */}
          <div className="flex items-center gap-1 rounded bg-[#151C28] border border-[#1E293B] p-0.5 text-[11px] font-mono">
            {[
              { ms: 2000, label: "Turbo 2s" },
              { ms: 3500, label: "Balanced 3.5s" },
              { ms: 6000, label: "Calm 6s" },
            ].map((c) => (
              <button
                key={c.ms}
                onClick={() => onChangeCadenceMs(c.ms)}
                className={`px-2 py-0.5 rounded transition ${
                  cadenceMs === c.ms
                    ? "bg-[#38BDF8]/20 text-[#38BDF8] font-semibold"
                    : "text-[#64748B] hover:text-[#CBD5E1]"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <button
            onClick={onStepAutotradeOnce}
            disabled={busyAction !== null || runningBotsCount === 0}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-mono bg-[#151C28] text-[#00E599] border border-[#00E599]/35 hover:bg-[#00E599]/15 transition disabled:opacity-40"
            title="Manually trigger 1 autotrading batch cycle across running bots"
          >
            <PlayCircle className="w-3.5 h-3.5" />
            <span>Step Cycle</span>
          </button>

          <button
            onClick={onResetSession}
            disabled={busyAction !== null}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-mono bg-[#151C28] text-[#94A3B8] border border-[#1E293B] hover:text-[#F1F5F9] transition disabled:opacity-40"
            title="Reset virtual balance to $10,000.00 and clear session PnL"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset $10k</span>
          </button>
        </div>
      </div>

      {/* Scrolling Execution Table */}
      <div className="overflow-x-auto max-h-[310px] overflow-y-auto">
        <table className="w-full text-left text-xs font-mono tabular-nums">
          <thead className="bg-[#0B0F16] text-[#64748B] border-b border-[#1E293B] sticky top-0 z-10">
            <tr>
              <th className="py-2.5 px-4">Contract Ref</th>
              <th className="py-2.5 px-3">Bot</th>
              <th className="py-2.5 px-3">Index</th>
              <th className="py-2.5 px-3">Contract</th>
              <th className="py-2.5 px-3">Entry → Exit Spot</th>
              <th className="py-2.5 px-3">Digit</th>
              <th className="py-2.5 px-3">Step</th>
              <th className="py-2.5 px-3">Stake</th>
              <th className="py-2.5 px-4 text-right">Net PnL</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E293B]">
            {executions.map((ex) => {
              const pip = SYMBOL_MAP[ex.symbol]?.pipSize ?? 2;
              const shortSym = SYMBOL_MAP[ex.symbol]?.shortLabel ?? ex.symbol;
              return (
                <tr key={ex.id} className="hover:bg-[#151C28]/60">
                  <td
                    className="py-2 px-4 text-[#94A3B8] flex items-center gap-1.5"
                    title={
                      ex.derivContractId
                        ? `Deriv Contract #${ex.derivContractId} • Proposal ${ex.derivProposalId || "-"} • Tx ${ex.derivTxId || "-"}`
                        : "Internal Paper Simulator Settlement"
                    }
                  >
                    <span
                      className={`px-1 py-0.2 rounded text-[9px] font-bold ${
                        ex.executionChannel === "DERIV_WS_LIVE"
                          ? "bg-[#00E599]/20 text-[#00E599]"
                          : "bg-[#151C28] text-[#64748B]"
                      }`}
                    >
                      {ex.executionChannel === "DERIV_WS_LIVE" ? "LIVE" : "SIM"}
                    </span>
                    <span>{ex.tradeRef}</span>
                  </td>
                  <td className="py-2 px-3">
                    <span className="text-[#38BDF8] font-bold">
                      {ex.botCode}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-[#F1F5F9] font-semibold">
                    {shortSym}
                  </td>
                  <td className="py-2 px-3 text-[#CBD5E1]">
                    {ex.directionLabel} ({ex.tickDuration}t)
                  </td>
                  <td className="py-2 px-3 text-[#94A3B8]">
                    {ex.entrySpot.toFixed(pip)} →{" "}
                    <span className="text-[#F1F5F9]">
                      {ex.exitSpot.toFixed(pip)}
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <span className="px-1.5 py-0.5 rounded bg-[#151C28] border border-[#1E293B] text-[#F1F5F9] font-bold">
                      {ex.exitDigit}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-[#94A3B8]">
                    {ex.stakingStep > 0 ? (
                      <span className="text-[#F59E0B]">S{ex.stakingStep}</span>
                    ) : (
                      "S0"
                    )}
                  </td>
                  <td className="py-2 px-3 text-[#CBD5E1]">
                    ${ex.stake.toFixed(2)}
                  </td>
                  <td
                    className={`py-2 px-4 text-right font-bold ${
                      ex.won ? "text-[#00E599]" : "text-[#FF444F]"
                    }`}
                  >
                    {ex.won ? "+" : ""}${ex.pnl.toFixed(2)}
                  </td>
                </tr>
              );
            })}
            {executions.length === 0 && (
              <tr>
                <td
                  colSpan={9}
                  className="py-8 text-center text-[#64748B] font-sans"
                >
                  No contracts settled in this session yet. Click &ldquo;Start Autotrade&rdquo; or &ldquo;Fire 1x&rdquo; on any bot.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
