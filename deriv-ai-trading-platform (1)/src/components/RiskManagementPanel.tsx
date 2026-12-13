"use client";

import React, { useState, useMemo, useEffect } from "react";
import type { RiskStrategyRow, TradingAccountRow } from "@/db/schema";
import { RISK_PRESETS } from "@/lib/deriv-markets";
import {
  simulateRiskEscalation,
  simulateMonteCarloCurves,
} from "@/lib/quant-engine";
import {
  ShieldAlert,
  ShieldCheck,
  Unlock,
  CheckCircle2,
  Calculator,
  TrendingUp,
  Infinity as InfinityIcon,
} from "lucide-react";

interface RiskManagementPanelProps {
  risk: RiskStrategyRow;
  account: TradingAccountRow;
  runningBotsCount: number;
  busyAction: string | null;
  onApplyPreset: (presetId: string) => Promise<void>;
  onSaveCustomRisk: (updates: Record<string, unknown>) => Promise<void>;
  onUnlockCircuitBreaker: () => Promise<void>;
}

export function RiskManagementPanel({
  risk,
  account,
  runningBotsCount,
  busyAction,
  onApplyPreset,
  onSaveCustomRisk,
  onUnlockCircuitBreaker,
}: RiskManagementPanelProps) {
  const [maxDailyLoss, setMaxDailyLoss] = useState(risk.maxDailyLoss);
  const [dailyTakeProfit, setDailyTakeProfit] = useState(risk.dailyTakeProfit);
  const [maxDrawdownPct, setMaxDrawdownPct] = useState(risk.maxDrawdownPct);
  const [maxConcurrentBots, setMaxConcurrentBots] = useState(
    risk.maxConcurrentBots
  );
  const [maxConsecutiveLosses, setMaxConsecutiveLosses] = useState(
    risk.maxConsecutiveLosses
  );
  const [maxStakeCap, setMaxStakeCap] = useState(risk.maxStakeCap);
  const [globalStakingOverride, setGlobalStakingOverride] = useState(
    risk.globalStakingOverride
  );
  const [globalMultiplierCap, setGlobalMultiplierCap] = useState(
    risk.globalMultiplierCap
  );
  const [cooldownSeconds, setCooldownSeconds] = useState(risk.cooldownSeconds);
  const [autoPauseHighVolatility, setAutoPauseHighVolatility] = useState(
    risk.autoPauseHighVolatility
  );

  // Sync local form whenever preset / server risk updates
  useEffect(() => {
    setMaxDailyLoss(risk.maxDailyLoss);
    setDailyTakeProfit(risk.dailyTakeProfit);
    setMaxDrawdownPct(risk.maxDrawdownPct);
    setMaxConcurrentBots(risk.maxConcurrentBots);
    setMaxConsecutiveLosses(risk.maxConsecutiveLosses);
    setMaxStakeCap(risk.maxStakeCap);
    setGlobalStakingOverride(risk.globalStakingOverride);
    setGlobalMultiplierCap(risk.globalMultiplierCap);
    setCooldownSeconds(risk.cooldownSeconds);
    setAutoPauseHighVolatility(risk.autoPauseHighVolatility);
  }, [risk]);

  // Interactive Escalation Simulator inputs (Uncapped)
  const [simBaseStake, setSimBaseStake] = useState(2.0);
  const [simMultiplier, setSimMultiplier] = useState(
    risk.globalMultiplierCap > 0 ? risk.globalMultiplierCap : 2.0
  );
  const [simPayoutPct, setSimPayoutPct] = useState(95.4);
  const [simWinRatePct, setSimWinRatePct] = useState(64.0);

  const effectiveSimMult =
    globalMultiplierCap > 0
      ? Math.min(globalMultiplierCap, simMultiplier)
      : simMultiplier;

  const escalationRows = useMemo(
    () =>
      simulateRiskEscalation({
        baseStake: Math.max(0.35, simBaseStake),
        multiplier: Math.max(1.0, effectiveSimMult),
        payoutPct: Math.max(1, simPayoutPct),
        winRatePct: Math.max(1, Math.min(99, simWinRatePct)),
        maxSteps: 10,
        stakingMethod:
          globalStakingOverride === "BOT_DEFAULT"
            ? "MARTINGALE"
            : globalStakingOverride,
        maxStakeCap,
      }),
    [
      simBaseStake,
      effectiveSimMult,
      simPayoutPct,
      simWinRatePct,
      globalStakingOverride,
      maxStakeCap,
    ]
  );

  const mcBands = useMemo(
    () =>
      simulateMonteCarloCurves({
        startingBalance: account.balance,
        baseStake: Math.max(0.35, simBaseStake),
        multiplier: Math.max(1.0, effectiveSimMult),
        winRatePct: Math.max(1, Math.min(99, simWinRatePct)),
        payoutPct: Math.max(1, simPayoutPct),
        maxDailyLoss,
        dailyTakeProfit,
        tradesCount: 35,
        pathsCount: 100,
      }),
    [
      account.balance,
      simBaseStake,
      effectiveSimMult,
      simWinRatePct,
      simPayoutPct,
      maxDailyLoss,
      dailyTakeProfit,
    ]
  );

  const activeWindowPnl = account.sessionPnl - (risk.pnlAnchor ?? 0);
  const lossUtilPct =
    risk.maxDailyLoss > 0 && activeWindowPnl < 0
      ? Math.min(100, (Math.abs(activeWindowPnl) / risk.maxDailyLoss) * 100)
      : 0;

  const profitUtilPct =
    risk.dailyTakeProfit > 0 && activeWindowPnl > 0
      ? Math.min(100, (activeWindowPnl / risk.dailyTakeProfit) * 100)
      : 0;

  const ddUtilPct =
    risk.maxDrawdownPct > 0
      ? Math.min(100, (risk.currentDrawdownPct / risk.maxDrawdownPct) * 100)
      : 0;

  // Monte Carlo SVG coordinates
  const allBandVals = [...mcBands.p95, ...mcBands.p05];
  const minMc = Math.min(...allBandVals);
  const maxMc = Math.max(...allBandVals);
  const rangeMc = Math.max(1, maxMc - minMc);
  const svgW = 480;
  const svgH = 145;

  const mapBand = (arr: number[]) =>
    arr
      .map((v, i) => {
        const x = ((i / Math.max(1, arr.length - 1)) * svgW).toFixed(1);
        const y = (
          svgH -
          12 -
          ((v - minMc) / rangeMc) * (svgH - 24)
        ).toFixed(1);
        return `${x},${y}`;
      })
      .join(" ");

  const isLocked =
    risk.sessionLossLockTriggered || risk.sessionProfitLockTriggered;

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveCustomRisk({
      activeProfileName: "CUSTOM_QUANT",
      maxDailyLoss,
      dailyTakeProfit,
      maxDrawdownPct,
      maxConcurrentBots,
      maxConsecutiveLosses,
      maxStakeCap,
      globalStakingOverride,
      globalMultiplierCap,
      cooldownSeconds,
      autoPauseHighVolatility,
    });
  };

  const handleRemoveAllLimitsNow = async () => {
    setMaxDailyLoss(0);
    setDailyTakeProfit(0);
    setMaxDrawdownPct(0);
    setMaxConcurrentBots(60);
    setMaxConsecutiveLosses(0);
    setMaxStakeCap(0);
    setGlobalStakingOverride("BOT_DEFAULT");
    setGlobalMultiplierCap(0);
    setCooldownSeconds(0);
    setAutoPauseHighVolatility(false);

    await onApplyPreset("UNLIMITED_NO_CAPS");
  };

  return (
    <div className="space-y-4">
      {/* Circuit Breaker Alert Banner if Tripped */}
      {isLocked && (
        <div className="p-4 rounded-lg bg-[#FF444F]/15 border border-[#FF444F]/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-[#FF444F]" />
            <div>
              <div className="font-display text-sm font-bold text-[#F1F5F9]">
                {risk.sessionLossLockTriggered
                  ? "CAPITAL PROTECTION CIRCUIT BREAKER LOCKED (STOP-LOSS / DRAWDOWN HIT)"
                  : "DAILY TAKE-PROFIT TARGET LOCKED! SESSION GAINS SECURED"}
              </div>
              <div className="text-xs text-[#CBD5E1]">
                Master Autotrading was paused by an active guardrail. Unlock or switch to Unlimited (No Caps) to trade without limits.
              </div>
            </div>
          </div>
          <button
            onClick={onUnlockCircuitBreaker}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#F1F5F9] text-[#080B10] text-xs font-bold hover:bg-white transition"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>Unlock Circuit Breaker</span>
          </button>
        </div>
      )}

      {/* Risk Strategy Presets (Including Unlimited / No Caps) */}
      <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00E599]" />
            <h2 className="font-display text-base font-bold text-[#F1F5F9]">
              RISK MANAGEMENT STRATEGY &amp; STAKING FREEDOM
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded bg-[#00E599]/15 text-[#00E599] text-xs font-mono font-bold">
            ACTIVE PROFILE: {risk.activeProfileName}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {RISK_PRESETS.map((preset) => {
            const active = risk.activeProfileName === preset.id;
            const isUncapped = preset.id === "UNLIMITED_NO_CAPS";
            return (
              <button
                key={preset.id}
                onClick={() => onApplyPreset(preset.id)}
                disabled={busyAction !== null}
                className={`text-left p-3 rounded-md border transition flex flex-col justify-between gap-2 ${
                  active
                    ? "bg-[#131B27] border-[#00E599] shadow-[0_0_15px_rgba(0,229,153,0.1)]"
                    : "bg-[#0B0F16] border-[#1E293B] hover:border-[#38BDF8]/50"
                }`}
              >
                <div>
                  <div className="font-display text-xs font-bold text-[#F1F5F9] flex items-center justify-between gap-1">
                    <span className={isUncapped ? "text-[#00E599]" : ""}>
                      {preset.label}
                    </span>
                    {active && (
                      <span className="w-2 h-2 rounded-full bg-[#00E599] shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-[#94A3B8] mt-1 leading-snug">
                    {preset.tagline}
                  </p>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-[#38BDF8] pt-1 border-t border-[#1E293B]">
                  {isUncapped
                    ? "SL OFF • TP OFF • NO STAKE CAP"
                    : `SL -$${preset.maxDailyLoss} • TP +$${preset.dailyTakeProfit}`}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Utilization Gauges */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 font-mono tabular-nums text-xs">
          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B]">
            <div className="flex justify-between text-[11px] text-[#94A3B8]">
              <span>DAILY STOP-LOSS</span>
              <span
                className={
                  risk.maxDailyLoss > 0 ? "text-[#FF444F]" : "text-[#00E599]"
                }
              >
                {risk.maxDailyLoss > 0
                  ? `-$${risk.maxDailyLoss}`
                  : "UNLIMITED (OFF)"}
              </span>
            </div>
            <div className="w-full h-2 rounded bg-[#1E293B] mt-2 overflow-hidden">
              <div
                style={{ width: `${lossUtilPct}%` }}
                className="h-full bg-[#FF444F] transition-all"
              />
            </div>
            <div className="text-[11px] text-[#64748B] mt-1">
              {risk.maxDailyLoss > 0
                ? `Used: ${lossUtilPct.toFixed(1)}%`
                : "No daily stop-loss cap active"}
            </div>
          </div>

          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B]">
            <div className="flex justify-between text-[11px] text-[#94A3B8]">
              <span>DAILY TAKE-PROFIT</span>
              <span className="text-[#00E599]">
                {risk.dailyTakeProfit > 0
                  ? `+$${risk.dailyTakeProfit}`
                  : "UNLIMITED (OFF)"}
              </span>
            </div>
            <div className="w-full h-2 rounded bg-[#1E293B] mt-2 overflow-hidden">
              <div
                style={{ width: `${profitUtilPct}%` }}
                className="h-full bg-[#00E599] transition-all"
              />
            </div>
            <div className="text-[11px] text-[#64748B] mt-1">
              {risk.dailyTakeProfit > 0
                ? `Progress: ${profitUtilPct.toFixed(1)}%`
                : "Profits run uncapped"}
            </div>
          </div>

          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B]">
            <div className="flex justify-between text-[11px] text-[#94A3B8]">
              <span>PORTFOLIO DRAWDOWN</span>
              <span
                className={
                  risk.maxDrawdownPct > 0 ? "text-[#F59E0B]" : "text-[#00E599]"
                }
              >
                {risk.maxDrawdownPct > 0
                  ? `${risk.currentDrawdownPct}% / ${risk.maxDrawdownPct}%`
                  : `${risk.currentDrawdownPct}% (NO LOCK)`}
              </span>
            </div>
            <div className="w-full h-2 rounded bg-[#1E293B] mt-2 overflow-hidden">
              <div
                style={{ width: `${ddUtilPct}%` }}
                className="h-full bg-[#F59E0B] transition-all"
              />
            </div>
            <div className="text-[11px] text-[#64748B] mt-1">
              Peak Equity: ${risk.peakBalance.toFixed(2)}
            </div>
          </div>

          <div className="p-3 rounded bg-[#080B10] border border-[#1E293B]">
            <div className="flex justify-between text-[11px] text-[#94A3B8]">
              <span>STAKE &amp; STEP CAPS</span>
              <span className="text-[#00E599]">
                {risk.maxStakeCap > 0 ? `$${risk.maxStakeCap}` : "UNCAPPED"}
              </span>
            </div>
            <div className="w-full h-2 rounded bg-[#1E293B] mt-2 overflow-hidden">
              <div
                style={{
                  width: `${Math.min(100, (runningBotsCount / 60) * 100)}%`,
                }}
                className="h-full bg-[#38BDF8] transition-all"
              />
            </div>
            <div className="text-[11px] text-[#64748B] mt-1">
              Loss Streak: {risk.consecutiveLossCounter} /{" "}
              {risk.maxConsecutiveLosses > 0
                ? risk.maxConsecutiveLosses
                : "∞ (No Cap)"}
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Uncapped Guardrails Form + Escalation & Monte Carlo Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 5 Cols: Custom Guardrails Form (All Limits Removed) */}
        <form
          onSubmit={handleSaveForm}
          className="lg:col-span-5 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 flex flex-col justify-between gap-4 text-xs"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
              <div>
                <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                  Capital Guardrails &amp; Staking Rules
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Enter <strong className="text-[#00E599]">0</strong> on any
                  rule for Unlimited / Disabled, or enter any custom value without limits.
                </p>
              </div>

              <button
                type="button"
                onClick={handleRemoveAllLimitsNow}
                disabled={busyAction !== null}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#38BDF8] font-mono text-[11px] font-bold hover:bg-[#38BDF8]/25 transition disabled:opacity-50"
                title="Sets all Capital Guardrails & Staking Caps to 0 (Unlimited / Disabled)"
              >
                <InfinityIcon className="w-3.5 h-3.5" />
                <span>Set All Unlimited (0)</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Max Daily Stop-Loss ($ • 0 = Off)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={maxDailyLoss}
                  onChange={(e) => setMaxDailyLoss(Number(e.target.value))}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Daily Take-Profit ($ • 0 = Off)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={dailyTakeProfit}
                  onChange={(e) => setDailyTakeProfit(Number(e.target.value))}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Max Drawdown Lock (% • 0 = Off)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={maxDrawdownPct}
                  onChange={(e) => setMaxDrawdownPct(Number(e.target.value))}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Target Fleet Capacity
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={maxConcurrentBots}
                  onChange={(e) => setMaxConcurrentBots(Number(e.target.value))}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#00E599] font-bold"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Loss Streak Step Cap (0 = ∞)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={maxConsecutiveLosses}
                  onChange={(e) =>
                    setMaxConsecutiveLosses(Number(e.target.value))
                  }
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Max Single Stake ($ • 0 = Uncapped)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={maxStakeCap}
                  onChange={(e) => setMaxStakeCap(Number(e.target.value))}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Global Staking Override
                </label>
                <select
                  value={globalStakingOverride}
                  onChange={(e) => setGlobalStakingOverride(e.target.value)}
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-2.5 py-2 font-mono text-[#F1F5F9]"
                >
                  <option value="BOT_DEFAULT">Per-Bot Calibrated Default</option>
                  <option value="FLAT">Force All Flat Stake</option>
                  <option value="MARTINGALE">Force Geometric Martingale</option>
                  <option value="DALEMBERT">Force D&apos;Alembert Linear</option>
                  <option value="OSCARS_GRIND">Force Oscar&apos;s Grind</option>
                  <option value="KELLY_FRACTIONAL">Force Fractional Kelly</option>
                  <option value="COMPOUND_WIN">Force Positive Compounding</option>
                </select>
              </div>

              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Multiplier Cap (0 = Uncapped)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={globalMultiplierCap}
                  onChange={(e) =>
                    setGlobalMultiplierCap(Number(e.target.value))
                  }
                  className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                />
              </div>
            </div>

            <label className="flex items-center justify-between p-2.5 rounded bg-[#080B10] border border-[#1E293B] cursor-pointer">
              <span className="text-[#CBD5E1]">
                Auto-Pause Bots During Extreme Spike / Z &gt; 3.2σ
              </span>
              <input
                type="checkbox"
                checked={autoPauseHighVolatility}
                onChange={(e) => setAutoPauseHighVolatility(e.target.checked)}
                className="accent-[#00E599] w-4 h-4"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={busyAction !== null}
            className="w-full py-2.5 px-4 rounded bg-[#00E599] text-[#04120C] font-display text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#00E599]/90 transition disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Save Capital &amp; Staking Rules</span>
          </button>
        </form>

        {/* Right 7 Cols: Staking Escalation Table & Monte Carlo Equity Fan */}
        <div className="lg:col-span-7 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#38BDF8]" />
              <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                Staking Escalation &amp; Monte Carlo Simulator (100 Paths)
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <label className="flex items-center gap-1 text-[#94A3B8]">
                Base $
                <input
                  type="number"
                  min={0.35}
                  step="any"
                  value={simBaseStake}
                  onChange={(e) => setSimBaseStake(Number(e.target.value))}
                  className="w-16 bg-[#151C28] border border-[#1E293B] rounded px-1.5 py-0.5 text-[#F1F5F9]"
                />
              </label>
              <label className="flex items-center gap-1 text-[#94A3B8]">
                Mult x
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={simMultiplier}
                  onChange={(e) => setSimMultiplier(Number(e.target.value))}
                  className="w-14 bg-[#151C28] border border-[#1E293B] rounded px-1.5 py-0.5 text-[#F1F5F9]"
                />
              </label>
              <label className="flex items-center gap-1 text-[#94A3B8]">
                Payout %
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={simPayoutPct}
                  onChange={(e) => setSimPayoutPct(Number(e.target.value))}
                  className="w-16 bg-[#151C28] border border-[#1E293B] rounded px-1.5 py-0.5 text-[#F1F5F9]"
                />
              </label>
              <label className="flex items-center gap-1 text-[#94A3B8]">
                Win %
                <input
                  type="number"
                  min={1}
                  max={99}
                  step="any"
                  value={simWinRatePct}
                  onChange={(e) => setSimWinRatePct(Number(e.target.value))}
                  className="w-14 bg-[#151C28] border border-[#1E293B] rounded px-1.5 py-0.5 text-[#F1F5F9]"
                />
              </label>
            </div>
          </div>

          {/* Monte Carlo Fan Chart */}
          <div className="bg-[#080B10] border border-[#1E293B] rounded p-3 relative">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums mb-1">
              <span className="flex items-center gap-1 text-[#00E599]">
                <TrendingUp className="w-3.5 h-3.5" />
                Expected 35-Trade Equity: $
                {mcBands.expectedFinalEquity.toFixed(2)}
              </span>
              <span className="text-[#94A3B8]">
                {maxDailyLoss > 0 ? "Stop-Loss Hit Risk: " : "Zero-Equity Ruin Risk: "}
                <strong
                  className={
                    mcBands.ruinProbabilityPct > 15
                      ? "text-[#FF444F]"
                      : "text-[#00E599]"
                  }
                >
                  {mcBands.ruinProbabilityPct}%
                </strong>
              </span>
            </div>
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              preserveAspectRatio="none"
              className="w-full h-[125px]"
            >
              <polyline
                fill="none"
                stroke="#00E599"
                strokeWidth="1.8"
                points={mapBand(mcBands.p95)}
              />
              <polyline
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.2"
                points={mapBand(mcBands.p50)}
              />
              <polyline
                fill="none"
                stroke="#FF444F"
                strokeWidth="1.6"
                strokeDasharray="4 2"
                points={mapBand(mcBands.p05)}
              />
            </svg>
            <div className="flex items-center justify-between text-[10px] font-mono text-[#64748B] mt-1">
              <span>Trade 0 (${account.balance.toFixed(0)})</span>
              <span className="text-[#00E599]">95th Pct</span>
              <span className="text-[#38BDF8]">50th Median</span>
              <span className="text-[#FF444F]">5th Tail Risk</span>
              <span>Trade +35</span>
            </div>
          </div>

          {/* 10-Step Escalation Table */}
          <div className="overflow-x-auto border border-[#1E293B] rounded">
            <table className="w-full text-left text-[11px] font-mono tabular-nums">
              <thead className="bg-[#0B0F16] text-[#64748B] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2 px-3">Step</th>
                  <th className="py-2 px-3">Next Stake</th>
                  <th className="py-2 px-3">Cumul. Risk</th>
                  <th className="py-2 px-3">Gross Win</th>
                  <th className="py-2 px-3">Net Recovery</th>
                  <th className="py-2 px-3">Streak Survival</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {escalationRows.map((r) => {
                  const capped =
                    maxConsecutiveLosses > 0 && r.step > maxConsecutiveLosses;
                  return (
                    <tr
                      key={r.step}
                      className={
                        capped
                          ? "opacity-45 bg-[#080B10]"
                          : "hover:bg-[#151C28]/50"
                      }
                    >
                      <td className="py-1.5 px-3 font-bold text-[#F1F5F9]">
                        #{r.step} {capped ? "(RESET)" : ""}
                      </td>
                      <td className="py-1.5 px-3 text-[#38BDF8]">
                        ${r.stake.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-[#F59E0B]">
                        ${r.cumulativeExposure.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-[#CBD5E1]">
                        +${r.grossWinProfit.toFixed(2)}
                      </td>
                      <td
                        className={`py-1.5 px-3 font-semibold ${
                          r.netRecoveryProfit >= 0
                            ? "text-[#00E599]"
                            : "text-[#FF444F]"
                        }`}
                      >
                        {r.netRecoveryProfit >= 0 ? "+" : ""}$
                        {r.netRecoveryProfit.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-3 text-[#00E599]">
                        {r.survivalProbabilityPct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
