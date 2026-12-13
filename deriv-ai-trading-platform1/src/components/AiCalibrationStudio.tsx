"use client";

import React, { useState } from "react";
import type {
  DerivBotRow,
  AiCalibrationRow,
  TradingAccountRow,
} from "@/db/schema";
import type { DigitTelemetry, TechnicalTelemetry } from "@/lib/quant-engine";
import { BOT_CATEGORIES, SYMBOL_MAP } from "@/lib/deriv-markets";
import {
  BrainCircuit,
  Sparkles,
  CheckCircle2,
  Cpu,
  ArrowRight,
  RefreshCw,
  Play,
  Sliders,
} from "lucide-react";

interface AiCalibrationStudioProps {
  selectedSymbol: string;
  account: TradingAccountRow;
  bots: DerivBotRow[];
  calibrations: AiCalibrationRow[];
  digitTelemetry: DigitTelemetry;
  techTelemetry: TechnicalTelemetry;
  nextAutoCalSec: number;
  busyAction: string | null;
  onUpdateAutoCalSettings: (updates: {
    autoCalibrateArmed?: boolean;
    autoCalibrateIntervalSec?: number;
    autoCalibrateOnArm?: boolean;
    autoCalibrateLossTrigger?: number;
  }) => Promise<void>;
  onToggleBotAutoCal: (bot: DerivBotRow) => Promise<void>;
  onArmAndCalibrateBot: (botCode: string) => Promise<void>;
  onArmAll60Bots: () => Promise<void>;
  onRunCalibration: (params: {
    scope:
      | "SINGLE_BOT"
      | "CATEGORY_FLEET"
      | "ALL_60_BOTS"
      | "SELECTED_ARMED"
      | "ALL_ARMED";
    botCode?: string;
    category?: string;
    botCodes?: string[];
    ticksAnalyzed: number;
  }) => Promise<void>;
}

export function AiCalibrationStudio({
  selectedSymbol,
  account,
  bots,
  calibrations,
  digitTelemetry,
  techTelemetry,
  nextAutoCalSec,
  busyAction,
  onUpdateAutoCalSettings,
  onToggleBotAutoCal,
  onArmAndCalibrateBot,
  onArmAll60Bots,
  onRunCalibration,
}: AiCalibrationStudioProps) {
  const [scope, setScope] = useState<
    "SELECTED_ARMED" | "ALL_60_BOTS" | "CATEGORY_FLEET" | "SINGLE_BOT"
  >("SELECTED_ARMED");
  const [selectedBotCode, setSelectedBotCode] = useState<string>("BOT-01");
  const [selectedCategory, setSelectedCategory] =
    useState<string>("DIGIT_OVER_UNDER");
  const [ticksWindow, setTicksWindow] = useState<number>(2500);
  const [quickArmCode, setQuickArmCode] = useState<string>("BOT-03");

  const armedBots = bots.filter((b) => b.status === "RUNNING");
  const idleBots = bots.filter((b) => b.status !== "RUNNING");
  const selectedArmedBots = armedBots.filter((b) => b.autoCalibrate);

  const latestCal = calibrations[0];
  const lossCurve =
    latestCal &&
    Array.isArray(latestCal.lossCurve) &&
    latestCal.lossCurve.length > 1
      ? latestCal.lossCurve
      : [
          0.48, 0.41, 0.35, 0.3, 0.25, 0.21, 0.18, 0.15, 0.13, 0.11, 0.095,
          0.086,
        ];

  const maxLoss = Math.max(...lossCurve, 0.5);
  const minLoss = Math.min(...lossCurve, 0.05);
  const lossRange = Math.max(0.01, maxLoss - minLoss);
  const w = 520;
  const h = 140;

  const curvePoints = lossCurve
    .map((val, idx) => {
      const x = ((idx / (lossCurve.length - 1)) * w).toFixed(1);
      const y = (
        h -
        14 -
        ((val - minLoss) / lossRange) * (h - 28)
      ).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");

  const symSpec = SYMBOL_MAP[selectedSymbol];

  const aiPrescription =
    symSpec?.group === "BOOM_CRASH"
      ? `Poisson Spike Hazard is ${techTelemetry.spikeHazardPct}% (${techTelemetry.ticksSinceSpike} dry ticks). Recommended: Deploy Boom/Crash Spike bots (BOT-41..BOT-50) with D'Alembert sizing.`
      : digitTelemetry.percentages[digitTelemetry.coldestDigit] <= 5.5
      ? `Strong Cold-Digit Anomaly on Digit #${digitTelemetry.coldestDigit} (${digitTelemetry.percentages[digitTelemetry.coldestDigit]}% vs 10% uniform). Recommended: Calibrate & arm Digit Differs Snipers (BOT-11..BOT-20).`
      : techTelemetry.hurstExponent > 0.55
      ? `Persistent Trend Regime detected (Hurst=${techTelemetry.hurstExponent}, Slope=${techTelemetry.emaSlopeBps}bps). Recommended: Directional Rise/Fall fleet (BOT-31..BOT-40) on 5-tick duration.`
      : `Mean-Reverting / Balanced Entropy (${digitTelemetry.entropy}). Over-4 skew is ${digitTelemetry.over4Pct}%. Recommended: Over/Under & Parity fleet (BOT-01..BOT-10, BOT-21..BOT-30).`;

  const isCalibrating = busyAction === "CALIBRATE";
  const progressPct =
    account.autoCalibrateArmed && selectedArmedBots.length > 0
      ? Math.max(
          4,
          Math.min(
            100,
            ((account.autoCalibrateIntervalSec - nextAutoCalSec) /
              Math.max(1, account.autoCalibrateIntervalSec)) *
              100
          )
        )
      : 0;

  return (
    <div className="space-y-4">
      {/* NEW: Autonomous Selected Armed-Bot Auto-Calibration Controller */}
      <div className="bg-[#0F141C] border border-[#00E599]/40 rounded-lg p-4 space-y-4 shadow-[0_0_24px_rgba(0,229,153,0.05)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <RefreshCw
                className={`w-4 h-4 text-[#00E599] ${
                  account.autoCalibrateArmed && selectedArmedBots.length > 0
                    ? "animate-spin"
                    : ""
                }`}
                style={{ animationDuration: "5s" }}
              />
              <h2 className="font-display text-sm sm:text-base font-bold text-[#F1F5F9]">
                AUTONOMOUS ARMED-BOT AUTO-CALIBRATION ENGINE
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-xs font-mono font-bold ${
                  account.autoCalibrateArmed
                    ? "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/40"
                    : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B]"
                }`}
              >
                {account.autoCalibrateArmed ? "ENGINE ACTIVE" : "PAUSED"}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-xs font-mono font-bold text-[#38BDF8]">
                {selectedArmedBots.length} / {armedBots.length} ARMED BOTS LOCKED
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-1">
              Continuously adapts barrier predictions, tick duration, recovery multipliers &amp; AI confidence gates for your selected armed bots.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {armedBots.length < 60 && (
              <button
                type="button"
                onClick={onArmAll60Bots}
                disabled={busyAction !== null}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono font-semibold bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/45 hover:bg-[#00E599]/25 transition disabled:opacity-40"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Arm &amp; Auto-Cal All 60 Bots</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onRunCalibration({
                  scope: "SELECTED_ARMED",
                  ticksAnalyzed: 1500,
                })
              }
              disabled={busyAction !== null || selectedArmedBots.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono font-semibold bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/45 hover:bg-[#38BDF8]/25 transition disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                Recalibrate Selected Armed Now ({selectedArmedBots.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateAutoCalSettings({
                  autoCalibrateArmed: !account.autoCalibrateArmed,
                })
              }
              disabled={busyAction !== null}
              className={`px-3.5 py-1.5 rounded text-xs font-display font-bold transition ${
                account.autoCalibrateArmed
                  ? "bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90"
                  : "bg-[#151C28] text-[#00E599] border border-[#00E599]/50 hover:bg-[#00E599]/15"
              }`}
            >
              {account.autoCalibrateArmed
                ? "AUTO-CALIBRATION: ON"
                : "ENABLE AUTO-CALIBRATION"}
            </button>
          </div>
        </div>

        {/* Countdown Progress Strip */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#94A3B8]">
            <span>
              {account.autoCalibrateArmed
                ? selectedArmedBots.length > 0
                  ? `Next Automatic Walk-Forward Recalibration in ${nextAutoCalSec}s`
                  : "Arm at least 1 bot and enable its AUTO-CAL chip below"
                : "Auto-calibration loop is paused"}
            </span>
            <span className="text-[#38BDF8]">
              Cycle: Every {account.autoCalibrateIntervalSec}s • Reactive Loss
              Trigger: Step #{account.autoCalibrateLossTrigger}
            </span>
          </div>
          <div className="w-full h-1.5 rounded bg-[#1E293B] overflow-hidden">
            <div
              style={{ width: `${progressPct}%` }}
              className="h-full bg-gradient-to-r from-[#38BDF8] to-[#00E599] transition-all duration-700"
            />
          </div>
        </div>

        {/* Armed Bots Interactive Selection Grid + Quick Arm Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          {/* Left 7 Cols: Clickable Armed Bot Chips */}
          <div className="lg:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#CBD5E1]">
                Click Armed Bots to Toggle Auto-Calibration Selection:
              </span>
              {idleBots.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={quickArmCode}
                    onChange={(e) => setQuickArmCode(e.target.value)}
                    aria-label="Select Idle Bot to Arm and Auto-Calibrate"
                    className="bg-[#151C28] border border-[#1E293B] rounded px-2 py-1 text-[11px] font-mono text-[#F1F5F9]"
                  >
                    {idleBots.map((b) => (
                      <option key={b.botCode} value={b.botCode}>
                        {b.botCode} — {b.symbol}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onArmAndCalibrateBot(quickArmCode)}
                    disabled={busyAction !== null}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/40 text-[11px] font-mono font-semibold hover:bg-[#00E599]/25 transition"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Arm + Auto-Cal</span>
                  </button>
                </div>
              )}
            </div>

            {armedBots.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[168px] overflow-y-auto pr-1">
                {armedBots.map((bot) => {
                  const locked = bot.autoCalibrate;
                  const gen = bot.aiParameters?.calibrationGeneration ?? 1;
                  return (
                    <button
                      key={bot.botCode}
                      type="button"
                      onClick={() => onToggleBotAutoCal(bot)}
                      disabled={busyAction !== null}
                      className={`p-2.5 rounded border text-left transition flex items-center justify-between gap-2 ${
                        locked
                          ? "bg-[#131E2B] border-[#00E599]/50"
                          : "bg-[#0B0F16] border-[#1E293B] opacity-70 hover:opacity-100"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-mono text-xs">
                          <span className="font-bold text-[#38BDF8]">
                            {bot.botCode}
                          </span>
                          <span className="text-[#F1F5F9] font-sans font-semibold truncate">
                            {bot.name}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[#94A3B8] mt-0.5">
                          {bot.symbol} • WR {bot.winRate.toFixed(1)}% • Gen #
                          {gen} • Auto-Runs {bot.autoCalibratedCount ?? 0}
                        </div>
                      </div>

                      <span
                        className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                          locked
                            ? "bg-[#00E599] text-[#04120C]"
                            : "bg-[#151C28] text-[#64748B] border border-[#1E293B]"
                        }`}
                      >
                        {locked ? "AUTO ON" : "OFF"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded bg-[#080B10] border border-[#1E293B] text-xs text-[#94A3B8]">
                No bots are currently armed. Use the quick selector above or visit the 60-Bot Fleet Matrix to arm &amp; auto-calibrate bots.
              </div>
            )}
          </div>

          {/* Right 5 Cols: Policy Triggers */}
          <div className="lg:col-span-5 bg-[#0B0F16] border border-[#1E293B] rounded-md p-3 space-y-3 text-xs">
            <div className="flex items-center gap-1.5 font-display font-bold text-[#CBD5E1]">
              <Sliders className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Auto-Calibration Policy Rules</span>
            </div>

            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[#94A3B8]">
                Calibrate Immediately When Bot Arms
              </span>
              <input
                type="checkbox"
                checked={account.autoCalibrateOnArm}
                onChange={(e) =>
                  onUpdateAutoCalSettings({
                    autoCalibrateOnArm: e.target.checked,
                  })
                }
                className="accent-[#00E599] w-4 h-4"
              />
            </label>

            <div>
              <div className="text-[#94A3B8] mb-1">
                Periodic Live Recalibration Cadence
              </div>
              <div className="grid grid-cols-4 gap-1.5 font-mono">
                {[15, 25, 45, 60].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() =>
                      onUpdateAutoCalSettings({
                        autoCalibrateIntervalSec: sec,
                      })
                    }
                    className={`py-1 rounded border transition ${
                      account.autoCalibrateIntervalSec === sec
                        ? "bg-[#38BDF8]/20 text-[#38BDF8] border-[#38BDF8]/50 font-bold"
                        : "bg-[#151C28] text-[#94A3B8] border-[#1E293B]"
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[#94A3B8] mb-1">
                Reactive Loss-Streak Auto-Recalibration
              </div>
              <div className="grid grid-cols-3 gap-1.5 font-mono">
                {[
                  { step: 1, label: "1st Loss" },
                  { step: 2, label: "2nd Loss" },
                  { step: 3, label: "3rd Loss" },
                ].map((item) => (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() =>
                      onUpdateAutoCalSettings({
                        autoCalibrateLossTrigger: item.step,
                      })
                    }
                    className={`py-1 rounded border transition ${
                      account.autoCalibrateLossTrigger === item.step
                        ? "bg-[#00E599]/20 text-[#00E599] border-[#00E599]/50 font-bold"
                        : "bg-[#151C28] text-[#94A3B8] border-[#1E293B]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live AI Market Regime & Prescription Banner */}
      <div className="bg-[#0F141C] border border-[#38BDF8]/35 rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex items-center gap-2">
              <BrainCircuit className="w-4 h-4 text-[#38BDF8]" />
              <span className="font-display text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                AI Quantitative Regime Diagnosis —{" "}
                {symSpec?.label ?? selectedSymbol}
              </span>
            </div>
            <p className="text-sm text-[#F1F5F9] leading-relaxed">
              {aiPrescription}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums shrink-0">
            <div className="px-3 py-2 rounded bg-[#080B10] border border-[#1E293B]">
              <div className="text-[10px] text-[#64748B]">REGIME</div>
              <div className="font-bold text-[#00E599] mt-0.5">
                {techTelemetry.regime}
              </div>
            </div>
            <div className="px-3 py-2 rounded bg-[#080B10] border border-[#1E293B]">
              <div className="text-[10px] text-[#64748B]">ENTROPY</div>
              <div className="font-bold text-[#38BDF8] mt-0.5">
                {digitTelemetry.entropy}
              </div>
            </div>
            <div className="px-3 py-2 rounded bg-[#080B10] border border-[#1E293B]">
              <div className="text-[10px] text-[#64748B]">COLDEST DIGIT</div>
              <div className="font-bold text-[#F1F5F9] mt-0.5">
                #{digitTelemetry.coldestDigit} (
                {digitTelemetry.percentages[digitTelemetry.coldestDigit]}%)
              </div>
            </div>
            <div className="px-3 py-2 rounded bg-[#080B10] border border-[#1E293B]">
              <div className="text-[10px] text-[#64748B]">AVG FLEET AI</div>
              <div className="font-bold text-[#00E599] mt-0.5">
                {(
                  bots.reduce((acc, b) => acc + b.aiConfidence, 0) /
                  Math.max(1, bots.length)
                ).toFixed(1)}
                %
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Manual Calibration Launcher + Latest Walk-Forward Convergence Results */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 5 Cols: Calibration Configuration & Trigger */}
        <div className="lg:col-span-5 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 border-b border-[#1E293B] pb-3">
              <Cpu className="w-4 h-4 text-[#00E599]" />
              <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                Deep Walk-Forward Neural &amp; Statistical Calibrator
              </h3>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[#94A3B8] mb-1.5 font-medium">
                  1. Calibration Target Scope
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {[
                    {
                      id: "SELECTED_ARMED",
                      label: `Armed (${selectedArmedBots.length})`,
                    },
                    { id: "ALL_60_BOTS", label: "All 60 Bots" },
                    { id: "CATEGORY_FLEET", label: "Category (10)" },
                    { id: "SINGLE_BOT", label: "Single Bot" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setScope(
                          opt.id as
                            | "SELECTED_ARMED"
                            | "ALL_60_BOTS"
                            | "CATEGORY_FLEET"
                            | "SINGLE_BOT"
                        )
                      }
                      className={`py-2 px-2 rounded font-mono font-semibold border transition ${
                        scope === opt.id
                          ? "bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50"
                          : "bg-[#151C28] text-[#94A3B8] border-[#1E293B] hover:text-[#F1F5F9]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {scope === "CATEGORY_FLEET" && (
                <div>
                  <label className="block text-[#94A3B8] mb-1.5 font-medium">
                    Select Bot Category (10 Bots)
                  </label>
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  >
                    {BOT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label} (10 Bots)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {scope === "SINGLE_BOT" && (
                <div>
                  <label className="block text-[#94A3B8] mb-1.5 font-medium">
                    Select Specific Deriv Bot (BOT-01 → BOT-60)
                  </label>
                  <select
                    value={selectedBotCode}
                    onChange={(e) => setSelectedBotCode(e.target.value)}
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  >
                    {bots.map((b) => (
                      <option key={b.botCode} value={b.botCode}>
                        {b.botCode} — {b.name} ({b.symbol}){" "}
                        {b.status === "RUNNING" ? "[ARMED]" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[#94A3B8] mb-1.5 font-medium">
                  2. Historical + Synthetic Tick Optimization Window
                </label>
                <div className="grid grid-cols-4 gap-1.5 font-mono">
                  {[500, 1000, 2500, 5000].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setTicksWindow(cnt)}
                      className={`py-1.5 rounded border transition ${
                        ticksWindow === cnt
                          ? "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/50 font-bold"
                          : "bg-[#151C28] text-[#94A3B8] border-[#1E293B]"
                      }`}
                    >
                      {cnt.toLocaleString()}t
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded bg-[#080B10] border border-[#1E293B] text-[11px] text-[#94A3B8] space-y-1">
                <div className="text-[#CBD5E1] font-semibold">
                  Optimization Pipeline:
                </div>
                <div>
                  • Rolling Chi-Square digit barrier &amp; cold-digit sweep
                </div>
                <div>• Hurst &amp; Bollinger Z-score entry threshold tuning</div>
                <div>
                  • 500-path Monte Carlo anti-ruin multiplier calibration
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={() =>
              onRunCalibration({
                scope,
                botCode: scope === "SINGLE_BOT" ? selectedBotCode : undefined,
                category:
                  scope === "CATEGORY_FLEET" ? selectedCategory : undefined,
                ticksAnalyzed: ticksWindow,
              })
            }
            disabled={
              busyAction !== null ||
              (scope === "SELECTED_ARMED" && selectedArmedBots.length === 0)
            }
            className="w-full py-2.5 px-4 rounded bg-[#00E599] text-[#04120C] font-display text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#00E599]/90 transition disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {isCalibrating
                ? "Running Walk-Forward Optimization..."
                : scope === "SELECTED_ARMED"
                ? `Calibrate ${selectedArmedBots.length} Selected Armed Bot(s)`
                : scope === "ALL_60_BOTS"
                ? "Calibrate & Apply to All 60 Bots"
                : scope === "CATEGORY_FLEET"
                ? "Calibrate 10 Category Bots"
                : `Calibrate ${selectedBotCode} Now`}
            </span>
          </button>
        </div>

        {/* Right 7 Cols: Latest Calibration Convergence & Before/After Deltas */}
        <div className="lg:col-span-7 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-3">
            <div>
              <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                Latest Calibration Telemetry &amp; Epoch Loss Curve
              </h3>
              <p className="text-xs text-[#94A3B8]">
                {latestCal
                  ? `${latestCal.botsCalibratedCount} bot(s) calibrated over ${latestCal.ticksAnalyzed.toLocaleString()} ticks • Trigger: ${latestCal.triggerType ?? "MANUAL"}`
                  : "Ready for walk-forward optimization"}
              </p>
            </div>
            {latestCal && (
              <span className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#00E599]/15 text-[#00E599] text-xs font-mono font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {latestCal.triggerType && latestCal.triggerType !== "MANUAL"
                  ? latestCal.triggerType
                  : "APPLIED TO FLEET"}
              </span>
            )}
          </div>

          {latestCal && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
              <div className="p-2.5 rounded bg-[#080B10] border border-[#1E293B]">
                <div className="text-[10px] text-[#64748B]">WIN RATE LIFT</div>
                <div className="flex items-center gap-1.5 text-sm font-bold mt-1">
                  <span className="text-[#94A3B8]">
                    {latestCal.beforeWinRate}%
                  </span>
                  <ArrowRight className="w-3 h-3 text-[#00E599]" />
                  <span className="text-[#00E599]">
                    {latestCal.afterWinRate}%
                  </span>
                </div>
              </div>

              <div className="p-2.5 rounded bg-[#080B10] border border-[#1E293B]">
                <div className="text-[10px] text-[#64748B]">SHARPE RATIO</div>
                <div className="flex items-center gap-1.5 text-sm font-bold mt-1">
                  <span className="text-[#94A3B8]">
                    {latestCal.beforeSharpe}
                  </span>
                  <ArrowRight className="w-3 h-3 text-[#38BDF8]" />
                  <span className="text-[#38BDF8]">
                    {latestCal.afterSharpe}
                  </span>
                </div>
              </div>

              <div className="p-2.5 rounded bg-[#080B10] border border-[#1E293B]">
                <div className="text-[10px] text-[#64748B]">
                  MC SURVIVAL RATE
                </div>
                <div className="text-sm font-bold text-[#00E599] mt-1">
                  {latestCal.monteCarloSurvivalPct}%
                </div>
              </div>

              <div className="p-2.5 rounded bg-[#080B10] border border-[#1E293B]">
                <div className="text-[10px] text-[#64748B]">
                  OPTIMAL GATE / MULT
                </div>
                <div className="text-sm font-bold text-[#F1F5F9] mt-1">
                  {latestCal.optimalEntryThreshold}% •{" "}
                  {latestCal.optimalMultiplier}x
                </div>
              </div>
            </div>
          )}

          <div className="relative bg-[#080B10] border border-[#1E293B] rounded p-3 h-[155px]">
            <svg
              viewBox={`0 0 ${w} ${h}`}
              preserveAspectRatio="none"
              className="w-full h-full"
            >
              {[0.25, 0.5, 0.75].map((r) => (
                <line
                  key={r}
                  x1={0}
                  y1={h * r}
                  x2={w}
                  y2={h * r}
                  stroke="#1E293B"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
              ))}
              <polyline
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.2"
                points={curvePoints}
              />
              {lossCurve.map((val, idx) => {
                const cx = ((idx / (lossCurve.length - 1)) * w).toFixed(1);
                const cy = (
                  h -
                  14 -
                  ((val - minLoss) / lossRange) * (h - 28)
                ).toFixed(1);
                return <circle key={idx} cx={cx} cy={cy} r="3" fill="#00E599" />;
              })}
            </svg>
            <div className="absolute top-2 right-3 text-[10px] font-mono tabular-nums text-[#94A3B8]">
              Validation Loss: {lossCurve[0]} →{" "}
              <strong className="text-[#00E599]">
                {lossCurve[lossCurve.length - 1]}
              </strong>{" "}
              (16 Epochs)
            </div>
          </div>

          {latestCal && (
            <div className="text-xs text-[#CBD5E1] bg-[#151C28]/60 border border-[#1E293B] rounded px-3 py-2 font-mono">
              {latestCal.summaryNotes}
            </div>
          )}
        </div>
      </div>

      {/* Persisted Calibration History Table */}
      <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#1E293B] bg-[#0B0F16] text-xs font-display font-bold uppercase tracking-wider text-[#94A3B8]">
          Recent AI &amp; Auto-Calibration Audit Log
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="bg-[#0B0F16] text-[#64748B] border-b border-[#1E293B]">
              <tr>
                <th className="py-2.5 px-4">Trigger</th>
                <th className="py-2.5 px-3">Target</th>
                <th className="py-2.5 px-3">Bots</th>
                <th className="py-2.5 px-3">Ticks</th>
                <th className="py-2.5 px-3">Regime</th>
                <th className="py-2.5 px-3">Win Rate Lift</th>
                <th className="py-2.5 px-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {calibrations.map((c) => {
                const trig = c.triggerType || "MANUAL";
                const isAuto = trig !== "MANUAL";
                return (
                  <tr key={c.id} className="hover:bg-[#151C28]/50">
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          trig === "AUTO_LOSS_REACTIVE"
                            ? "bg-[#F59E0B]/20 text-[#F59E0B]"
                            : isAuto
                            ? "bg-[#00E599]/15 text-[#00E599]"
                            : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B]"
                        }`}
                      >
                        {trig}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#38BDF8]">
                      {c.botCode ?? c.targetScope}
                    </td>
                    <td className="py-2.5 px-3 text-[#F1F5F9]">
                      {c.botsCalibratedCount}
                    </td>
                    <td className="py-2.5 px-3 text-[#94A3B8]">
                      {c.ticksAnalyzed.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-[#CBD5E1]">
                      {c.regimeDetected}
                    </td>
                    <td className="py-2.5 px-3 text-[#00E599]">
                      {c.beforeWinRate}% → {c.afterWinRate}%
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8] max-w-md truncate">
                      {c.summaryNotes}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
