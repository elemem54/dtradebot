"use client";

import React, { useState, useMemo } from "react";
import type { TradingSignalRow } from "@/db/schema";
import { Radar, RefreshCw, Zap, Bot, ShieldCheck } from "lucide-react";

interface BestSignalsScannerProps {
  signals: TradingSignalRow[];
  busyAction: string | null;
  onScanSignals: () => Promise<void>;
  onOneClickTradeSignal: (signalId: number, stake: number) => Promise<void>;
  onRouteSignalToBot: (signalId: number) => Promise<void>;
}

export function BestSignalsScanner({
  signals,
  busyAction,
  onScanSignals,
  onOneClickTradeSignal,
  onRouteSignalToBot,
}: BestSignalsScannerProps) {
  const [familyFilter, setFamilyFilter] = useState<string>("ALL");
  const [minConfidence, setMinConfidence] = useState<number>(75);
  const [quickStake, setQuickStake] = useState<number>(3.0);

  const filteredSignals = useMemo(() => {
    return signals.filter((s) => {
      if (s.confidence < minConfidence) return false;
      if (familyFilter === "DIGITS") {
        return s.contractType.startsWith("DIGIT");
      }
      if (familyFilter === "BOOM_CRASH") {
        return (
          s.symbol.startsWith("BOOM") || s.symbol.startsWith("CRASH")
        );
      }
      if (familyFilter === "DIRECTIONAL") {
        return (
          (s.contractType === "CALL" || s.contractType === "PUT") &&
          !s.symbol.startsWith("BOOM") &&
          !s.symbol.startsWith("CRASH")
        );
      }
      return true;
    });
  }, [signals, familyFilter, minConfidence]);

  return (
    <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg overflow-hidden">
      {/* Scanner Header & Controls */}
      <div className="p-4 border-b border-[#1E293B] bg-[#0B0F16] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-[#00E599]" />
              <h2 className="font-display text-base font-bold text-[#F1F5F9]">
                MULTI-INDEX BEST SIGNALS MATRIX
              </h2>
              <span className="px-2 py-0.5 rounded bg-[#00E599]/15 border border-[#00E599]/35 text-xs font-mono font-bold text-[#00E599]">
                {filteredSignals.length} HIGH-CONVICTION SETUPS
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Real-time quantitative setups ranked by AI Confidence, Chi-Square digit skew, Hurst regime & Poisson hazard rate.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 1-Click Stake Selector */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#151C28] border border-[#1E293B] text-xs font-mono">
              <span className="text-[#94A3B8]">1-Click Stake:</span>
              {[2, 5, 10, 25].map((amt) => (
                <button
                  key={amt}
                  onClick={() => setQuickStake(amt)}
                  className={`px-1.5 py-0.5 rounded transition ${
                    quickStake === amt
                      ? "bg-[#00E599] text-[#04120C] font-bold"
                      : "text-[#CBD5E1] hover:bg-[#1E293B]"
                  }`}
                >
                  ${amt}
                </button>
              ))}
            </div>

            <button
              onClick={onScanSignals}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[#38BDF8] text-[#04121D] hover:bg-[#38BDF8]/90 transition disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  busyAction === "SCAN_SIGNALS" ? "animate-spin" : ""
                }`}
              />
              <span>Scan All 18 Deriv Indices</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { id: "ALL", label: "All Signals" },
              { id: "DIGITS", label: "Digit Skew & Differs" },
              { id: "DIRECTIONAL", label: "Rise / Fall Impulse" },
              { id: "BOOM_CRASH", label: "Boom & Crash Spikes" },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFamilyFilter(f.id)}
                className={`px-2.5 py-1 rounded text-xs font-mono transition ${
                  familyFilter === f.id
                    ? "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/45 font-semibold"
                    : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B] hover:text-[#F1F5F9]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-xs font-mono">
            <span className="text-[#64748B]">Min AI Score:</span>
            {[75, 85, 90].map((th) => (
              <button
                key={th}
                onClick={() => setMinConfidence(th)}
                className={`px-2 py-0.5 rounded border transition ${
                  minConfidence === th
                    ? "bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/45 font-semibold"
                    : "bg-[#151C28] text-[#94A3B8] border-[#1E293B]"
                }`}
              >
                {th}%+
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Signals Grid */}
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {filteredSignals.map((sig, idx) => {
          const isTop3 = idx < 3;
          const isBull =
            sig.contractType === "CALL" ||
            sig.contractType === "DIGITOVER" ||
            sig.contractType === "DIGITDIFF" ||
            sig.contractType === "DIGITEVEN";

          return (
            <div
              key={sig.id}
              className={`rounded-md p-4 border flex flex-col justify-between gap-3 transition ${
                isTop3
                  ? "bg-[#131B27] border-[#00E599]/45"
                  : "bg-[#0B0F16] border-[#1E293B] hover:border-[#334155]"
              }`}
            >
              {/* Top Row: Rank + Symbol + Confidence */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                      isTop3
                        ? "bg-[#00E599] text-[#04120C]"
                        : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B]"
                    }`}
                  >
                    #{idx + 1} {isTop3 ? "PRIME" : "SIGNAL"}
                  </span>
                  <span className="font-mono text-xs font-bold text-[#F1F5F9]">
                    {sig.symbolLabel}
                  </span>
                  <span className="text-[11px] font-mono text-[#64748B]">
                    ({sig.tickDuration}t)
                  </span>
                </div>

                <div className="flex items-center gap-1 text-xs font-mono font-bold tabular-nums text-[#00E599]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{sig.confidence.toFixed(1)}% AI</span>
                </div>
              </div>

              {/* Actionable Direction & Payout */}
              <div className="flex items-baseline justify-between gap-2 py-2 px-3 rounded bg-[#080B10] border border-[#1E293B]">
                <div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    ACTION / BARRIER
                  </div>
                  <div
                    className={`font-mono text-sm font-bold mt-0.5 ${
                      isBull ? "text-[#00E599]" : "text-[#FF444F]"
                    }`}
                  >
                    {sig.directionLabel}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-[10px] text-[#64748B]">
                    PAYOUT / EDGE
                  </div>
                  <div className="text-xs font-bold text-[#38BDF8] mt-0.5">
                    {sig.payoutPct}% • +{sig.expectedEdgePct}% EV
                  </div>
                </div>
              </div>

              {/* Quantitative Indicator Rationale */}
              <p className="text-[11px] font-mono text-[#94A3B8] leading-relaxed">
                {sig.indicatorsSummary}
              </p>

              {/* Confidence Meter */}
              <div className="w-full h-1.5 rounded bg-[#1E293B] overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, sig.confidence)}%` }}
                  className="h-full bg-gradient-to-r from-[#38BDF8] to-[#00E599]"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => onOneClickTradeSignal(sig.id, quickStake)}
                  disabled={busyAction !== null}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded text-xs font-semibold bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90 transition disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5 fill-current" />
                  <span>1-Click Trade (${quickStake})</span>
                </button>

                <button
                  onClick={() => onRouteSignalToBot(sig.id)}
                  disabled={busyAction !== null}
                  title={`Assign setup & arm ${sig.supportingBotCode}`}
                  className="flex items-center gap-1 py-2 px-3 rounded text-xs font-mono bg-[#151C28] text-[#38BDF8] border border-[#38BDF8]/35 hover:bg-[#38BDF8]/15 transition disabled:opacity-50"
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>{sig.supportingBotCode}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
