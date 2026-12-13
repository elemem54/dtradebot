"use client";

import React, { useState, useMemo } from "react";
import type { DerivBotRow } from "@/db/schema";
import {
  BOT_CATEGORIES,
  DERIV_SYMBOLS,
  SYMBOL_MAP,
  formatContractLabel,
  getContractPayoutPct,
} from "@/lib/deriv-markets";
import {
  Play,
  Square,
  Sliders,
  Sparkles,
  Zap,
  Search,
  Layers,
  X,
  CheckCircle2,
  CheckSquare,
  Square as EmptySquare,
  Cpu,
} from "lucide-react";

interface BotFleetMatrixProps {
  bots: DerivBotRow[];
  maxConcurrentBots: number;
  autoCalibrateArmed: boolean;
  nextAutoCalSec: number;
  busyAction: string | null;
  selectedBotCodes: string[];
  onChangeSelectedBotCodes: (codes: string[]) => void;
  onToggleBot: (bot: DerivBotRow) => Promise<void>;
  onToggleBotAutoCal: (bot: DerivBotRow) => Promise<void>;
  onUpdateBotConfig: (
    botCode: string,
    updates: Record<string, unknown>
  ) => Promise<void>;
  onBatchAction: (
    action: string,
    extra?: Record<string, unknown>
  ) => Promise<void>;
  onCalibrateScope: (
    scope:
      | "SINGLE_BOT"
      | "CATEGORY_FLEET"
      | "ALL_60_BOTS"
      | "SELECTED_ARMED"
      | "ALL_ARMED",
    botCode?: string,
    category?: string,
    botCodes?: string[]
  ) => Promise<void>;
  onManualExecuteBot: (botCode: string) => Promise<void>;
}

function BotSparkline({
  points,
  positive,
}: {
  points: number[];
  positive: boolean;
}) {
  const arr = Array.isArray(points) && points.length > 1 ? points : [0, 0];
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  const range = Math.max(0.01, max - min);
  const w = 110;
  const h = 28;

  const coords = arr
    .map((val, idx) => {
      const x = ((idx / (arr.length - 1)) * w).toFixed(1);
      const y = (h - 3 - ((val - min) / range) * (h - 6)).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-[104px] h-[28px] shrink-0">
      <polyline
        fill="none"
        stroke={positive ? "#00E599" : "#FF444F"}
        strokeWidth="1.75"
        points={coords}
      />
    </svg>
  );
}

export function BotFleetMatrix({
  bots,
  maxConcurrentBots,
  autoCalibrateArmed,
  nextAutoCalSec,
  busyAction,
  selectedBotCodes,
  onChangeSelectedBotCodes,
  onToggleBot,
  onToggleBotAutoCal,
  onUpdateBotConfig,
  onBatchAction,
  onCalibrateScope,
  onManualExecuteBot,
}: BotFleetMatrixProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("SLOT");
  const [editingBot, setEditingBot] = useState<DerivBotRow | null>(null);

  // Local form state for editing modal
  const [formState, setFormState] = useState<{
    name: string;
    symbol: string;
    contractType: string;
    barrierPrediction: string;
    tickDuration: number;
    baseStake: number;
    stakingMethod: string;
    martingaleMultiplier: number;
    entryThreshold: number;
    autoCalibrate: boolean;
  } | null>(null);

  const openEditor = (bot: DerivBotRow) => {
    setEditingBot(bot);
    setFormState({
      name: bot.name,
      symbol: bot.symbol,
      contractType: bot.contractType,
      barrierPrediction:
        bot.barrierPrediction !== null && bot.barrierPrediction !== undefined
          ? String(bot.barrierPrediction)
          : "",
      tickDuration: bot.tickDuration,
      baseStake: bot.baseStake,
      stakingMethod: bot.stakingMethod,
      martingaleMultiplier: bot.martingaleMultiplier,
      entryThreshold: bot.entryThreshold,
      autoCalibrate: bot.autoCalibrate,
    });
  };

  const runningBots = useMemo(
    () => bots.filter((b) => b.status === "RUNNING"),
    [bots]
  );
  const runningCount = runningBots.length;

  const armedAutoCalCount = useMemo(
    () => runningBots.filter((b) => b.autoCalibrate).length,
    [runningBots]
  );

  const selectedArmedCount = useMemo(
    () =>
      bots.filter(
        (b) =>
          b.status === "RUNNING" && selectedBotCodes.includes(b.botCode)
      ).length,
    [bots, selectedBotCodes]
  );

  const toggleSelectBot = (botCode: string) => {
    if (selectedBotCodes.includes(botCode)) {
      onChangeSelectedBotCodes(selectedBotCodes.filter((c) => c !== botCode));
    } else {
      onChangeSelectedBotCodes([...selectedBotCodes, botCode]);
    }
  };

  const filteredBots = useMemo(() => {
    return bots
      .filter((b) => {
        if (selectedCategory !== "ALL" && b.category !== selectedCategory) {
          return false;
        }
        if (statusFilter === "RUNNING" && b.status !== "RUNNING") {
          return false;
        }
        if (statusFilter === "IDLE" && b.status === "RUNNING") {
          return false;
        }
        if (
          statusFilter === "AUTO_CAL_ARMED" &&
          !(b.status === "RUNNING" && b.autoCalibrate)
        ) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const hit =
            b.botCode.toLowerCase().includes(q) ||
            b.name.toLowerCase().includes(q) ||
            b.symbol.toLowerCase().includes(q) ||
            b.contractType.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        switch (sortBy) {
          case "CONFIDENCE":
            return b.aiConfidence - a.aiConfidence;
          case "PNL":
            return b.netPnl - a.netPnl;
          case "WINRATE":
            return b.winRate - a.winRate;
          case "SHARPE":
            return b.sharpeScore - a.sharpeScore;
          default:
            return a.slotNumber - b.slotNumber;
        }
      });
  }, [bots, selectedCategory, statusFilter, searchQuery, sortBy]);

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBot || !formState) return;
    const needsBarrier = [
      "DIGITOVER",
      "DIGITUNDER",
      "DIGITDIFF",
      "DIGITMATCH",
      "ACCU",
    ].includes(formState.contractType);

    await onUpdateBotConfig(editingBot.botCode, {
      name: formState.name,
      symbol: formState.symbol,
      contractType: formState.contractType,
      barrierPrediction:
        needsBarrier && formState.barrierPrediction !== ""
          ? Number(formState.barrierPrediction)
          : null,
      tickDuration: Number(formState.tickDuration),
      baseStake: Number(formState.baseStake),
      stakingMethod: formState.stakingMethod,
      martingaleMultiplier: Number(formState.martingaleMultiplier),
      entryThreshold: Number(formState.entryThreshold),
      autoCalibrate: formState.autoCalibrate,
    });
    setEditingBot(null);
  };

  return (
    <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg overflow-hidden">
      {/* Fleet Command Header */}
      <div className="p-4 border-b border-[#1E293B] bg-[#0B0F16] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="w-4 h-4 text-[#00E599]" />
              <h2 className="font-display text-base font-bold tracking-tight text-[#F1F5F9]">
                60-BOT ALGORITHMIC FLEET MATRIX
              </h2>
              <span className="px-2 py-0.5 rounded bg-[#00E599]/15 border border-[#00E599]/35 text-xs font-mono font-bold tabular-nums text-[#00E599]">
                {runningCount} / 60 ARMED
              </span>
              <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-xs font-mono font-bold tabular-nums text-[#38BDF8]">
                AUTO-CAL ARMED: {armedAutoCalCount}
                {autoCalibrateArmed && armedAutoCalCount > 0
                  ? ` (${nextAutoCalSec}s)`
                  : ""}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#00E599]/10 border border-[#00E599]/30 text-[11px] font-mono tabular-nums text-[#00E599]">
                UNLIMITED FLEET (60/60 SLOTS OPEN)
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Unlimited concurrency: select &amp; arm up to all 60 Deriv bots simultaneously with continuous AI walk-forward auto-calibration.
            </p>
          </div>

          {/* Batch Fleet Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                onChangeSelectedBotCodes(bots.map((b) => b.botCode));
                void onBatchAction("START_ALL_60");
              }}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90 transition disabled:opacity-50"
              title="Selects, arms, and auto-calibrates all 60 Deriv bots simultaneously"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>Select &amp; Arm All 60 Bots</span>
            </button>

            <button
              onClick={() => onBatchAction("START_TOP_AI", { count: 15 })}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40 hover:bg-[#38BDF8]/25 transition disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Deploy Top 15 AI</span>
            </button>

            <button
              onClick={() =>
                selectedCategory === "ALL"
                  ? onCalibrateScope("ALL_60_BOTS")
                  : onCalibrateScope(
                      "CATEGORY_FLEET",
                      undefined,
                      selectedCategory
                    )
              }
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#151C28] text-[#F1F5F9] border border-[#1E293B] hover:border-[#38BDF8]/60 transition disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {selectedCategory === "ALL"
                  ? "AI Calibrate All 60"
                  : "Calibrate Category (10)"}
              </span>
            </button>

            <button
              onClick={() => onBatchAction("PAUSE_ALL")}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#151C28] text-[#94A3B8] border border-[#1E293B] hover:text-[#FF444F] hover:border-[#FF444F]/40 transition disabled:opacity-50"
            >
              <Square className="w-3 h-3" />
              <span>Pause All</span>
            </button>
          </div>
        </div>

        {/* Selected Armed Bot Auto-Calibration Action Bar */}
        <div className="p-2.5 rounded-md bg-[#111824] border border-[#38BDF8]/30 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="flex items-center gap-1.5 text-[#38BDF8] font-bold">
              <Cpu className="w-3.5 h-3.5" />
              <span>SELECTED BOT AUTO-CALIBRATION:</span>
            </span>

            <button
              type="button"
              onClick={() =>
                onChangeSelectedBotCodes(bots.map((b) => b.botCode))
              }
              className="px-2.5 py-1 rounded bg-[#00E599]/15 border border-[#00E599]/40 text-[#00E599] font-semibold hover:bg-[#00E599]/25 transition"
            >
              Select All 60 ({bots.length})
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeSelectedBotCodes(runningBots.map((b) => b.botCode))
              }
              className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B] text-[#CBD5E1] hover:border-[#38BDF8]/50 transition"
            >
              Select Armed ({runningCount})
            </button>

            {filteredBots.length < bots.length && (
              <button
                type="button"
                onClick={() =>
                  onChangeSelectedBotCodes(filteredBots.map((b) => b.botCode))
                }
                className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B] text-[#CBD5E1] hover:border-[#38BDF8]/50 transition"
              >
                Select Filtered ({filteredBots.length})
              </button>
            )}

            {selectedBotCodes.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeSelectedBotCodes([])}
                className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B] text-[#94A3B8] hover:text-[#FF444F] transition"
              >
                Clear ({selectedBotCodes.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null || selectedBotCodes.length === 0}
              onClick={() =>
                onBatchAction("ARM_AND_CALIBRATE_SELECTED", {
                  botCodes: selectedBotCodes,
                  exclusiveAutoCal: true,
                })
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90 transition disabled:opacity-40"
              title="Arms the selected bots, locks Auto-Calibration exclusively onto them, and runs immediate Walk-Forward AI Calibration"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                Arm &amp; Auto-Calibrate Selected ({selectedBotCodes.length})
              </span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null || runningCount === 0}
              onClick={() =>
                selectedArmedCount > 0
                  ? onCalibrateScope(
                      "SELECTED_ARMED",
                      undefined,
                      undefined,
                      selectedBotCodes
                    )
                  : onCalibrateScope("SELECTED_ARMED")
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-mono font-semibold bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/45 hover:bg-[#38BDF8]/25 transition disabled:opacity-40"
              title="Immediately run Walk-Forward AI Calibration on selected armed bots"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>
                Calibrate{" "}
                {selectedArmedCount > 0
                  ? `Selected Armed (${selectedArmedCount})`
                  : `Auto-Cal Armed (${armedAutoCalCount})`}
              </span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedCategory("ALL")}
            className={`px-2.5 py-1 rounded text-xs font-mono font-semibold shrink-0 transition ${
              selectedCategory === "ALL"
                ? "bg-[#00E599] text-[#04120C]"
                : "bg-[#151C28] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B]"
            }`}
          >
            ALL FLEET (60)
          </button>
          {BOT_CATEGORIES.map((cat) => {
            const catActive = selectedCategory === cat.id;
            const catRunning = bots.filter(
              (b) => b.category === cat.id && b.status === "RUNNING"
            ).length;
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-2.5 py-1 rounded text-xs font-mono font-medium shrink-0 flex items-center gap-1.5 transition ${
                  catActive
                    ? "bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/50"
                    : "bg-[#151C28] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B]"
                }`}
              >
                <span>{cat.shortLabel} (10)</span>
                {catRunning > 0 && (
                  <span className="px-1 rounded bg-[#00E599]/20 text-[#00E599] text-[10px]">
                    {catRunning} ON
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search, Status & Sort Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="relative flex-1 min-w-[210px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter BOT-01..60, V75, Boom, Differs..."
              className="w-full bg-[#151C28] border border-[#1E293B] rounded pl-8 pr-3 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#38BDF8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded bg-[#151C28] border border-[#1E293B] p-0.5 text-xs font-mono">
              {[
                { id: "ALL", label: `All (${bots.length})` },
                { id: "RUNNING", label: `Armed (${runningCount})` },
                {
                  id: "AUTO_CAL_ARMED",
                  label: `Auto-Cal Armed (${armedAutoCalCount})`,
                },
                { id: "IDLE", label: `Idle (${bots.length - runningCount})` },
              ].map((st) => (
                <button
                  key={st.id}
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded transition ${
                    statusFilter === st.id
                      ? "bg-[#1E293B] text-[#F1F5F9] font-semibold"
                      : "text-[#64748B] hover:text-[#CBD5E1]"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort Bots"
              className="bg-[#151C28] border border-[#1E293B] rounded px-2.5 py-1.5 text-xs font-mono text-[#CBD5E1] focus:outline-none focus:border-[#38BDF8]"
            >
              <option value="SLOT">Sort: Slot 01 → 60</option>
              <option value="CONFIDENCE">Sort: AI Confidence</option>
              <option value="PNL">Sort: Net Session PnL</option>
              <option value="WINRATE">Sort: Win Rate %</option>
              <option value="SHARPE">Sort: Sharpe Score</option>
            </select>
          </div>
        </div>
      </div>

      {/* 60-Bot Dense Grid */}
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3 max-h-[760px] overflow-y-auto">
        {filteredBots.map((bot) => {
          const isRunning = bot.status === "RUNNING";
          const isSelected = selectedBotCodes.includes(bot.botCode);
          const symShort = SYMBOL_MAP[bot.symbol]?.shortLabel ?? bot.symbol;
          const contractLabel = formatContractLabel(
            bot.contractType,
            bot.barrierPrediction
          );
          const pnlPositive = bot.netPnl >= 0;
          const genNum = bot.aiParameters?.calibrationGeneration ?? 1;

          return (
            <div
              key={bot.botCode}
              className={`rounded-md p-3.5 border transition flex flex-col justify-between gap-2.5 ${
                isSelected
                  ? "bg-[#141F2E] border-[#38BDF8] shadow-[0_0_18px_rgba(56,189,248,0.12)]"
                  : isRunning
                  ? "bg-[#131B27] border-[#00E599]/45 shadow-[0_0_18px_rgba(0,229,153,0.06)]"
                  : "bg-[#0B0F16] border-[#1E293B] hover:border-[#334155]"
              }`}
            >
              {/* Row 1: Selection Checkbox + Bot Code + Status LED + Auto-Cal Toggle */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleSelectBot(bot.botCode)}
                    aria-label={`Select ${bot.botCode}`}
                    className="text-[#94A3B8] hover:text-[#38BDF8] transition"
                  >
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 text-[#38BDF8]" />
                    ) : (
                      <EmptySquare className="w-4 h-4" />
                    )}
                  </button>

                  <span className="px-1.5 py-0.5 rounded bg-[#151C28] border border-[#1E293B] text-[11px] font-mono font-bold tabular-nums text-[#38BDF8]">
                    {bot.botCode}
                  </span>

                  <span
                    className={`flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                      isRunning
                        ? "bg-[#00E599]/15 text-[#00E599]"
                        : "bg-[#1E293B]/70 text-[#94A3B8]"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isRunning
                          ? "bg-[#00E599] animate-pulse-fast"
                          : "bg-[#64748B]"
                      }`}
                    />
                    {isRunning ? "ARMED" : bot.status}
                  </span>

                  {bot.currentStep > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/20 text-[#F59E0B] text-[10px] font-mono font-semibold">
                      S{bot.currentStep}
                    </span>
                  )}
                </div>

                {/* Per-Bot Auto-Calibrate Toggle Badge */}
                <button
                  type="button"
                  onClick={() => onToggleBotAutoCal(bot)}
                  disabled={busyAction !== null}
                  title="Toggle automatic AI calibration for this bot when armed"
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border transition ${
                    bot.autoCalibrate
                      ? isRunning && autoCalibrateArmed
                        ? "bg-[#38BDF8]/20 text-[#38BDF8] border-[#38BDF8]/50"
                        : "bg-[#151C28] text-[#38BDF8] border-[#38BDF8]/30"
                      : "bg-[#151C28] text-[#64748B] border-[#1E293B]"
                  }`}
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  <span>{bot.autoCalibrate ? `AUTO G#${genNum}` : "MANUAL"}</span>
                </button>
              </div>

              {/* Row 2: Bot Name + Contract Spec */}
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F1F5F9] truncate">
                  {bot.name}
                </h3>
                <div className="flex items-center justify-between gap-1.5 mt-1 text-[11px] font-mono text-[#94A3B8]">
                  <div className="flex items-center gap-1.5 truncate">
                    <span className="text-[#CBD5E1] font-semibold">
                      {symShort}
                    </span>
                    <span>•</span>
                    <span className="text-[#38BDF8]">{contractLabel}</span>
                    <span>•</span>
                    <span>{bot.tickDuration}t</span>
                  </div>
                  <span className="tabular-nums shrink-0">
                    ${bot.baseStake.toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Row 3: Telemetry Readout + Sparkline */}
              <div className="flex items-center justify-between gap-2 py-1.5 px-2 rounded bg-[#080B10] border border-[#1E293B]/80">
                <div className="space-y-0.5 font-mono tabular-nums">
                  <div className="text-[10px] text-[#64748B]">
                    AI{" "}
                    <strong className="text-[#38BDF8]">
                      {bot.aiConfidence.toFixed(1)}%
                    </strong>{" "}
                    • WR{" "}
                    <strong className="text-[#F1F5F9]">
                      {bot.winRate.toFixed(1)}%
                    </strong>
                  </div>
                  <div
                    className={`text-sm font-bold ${
                      pnlPositive ? "text-[#00E599]" : "text-[#FF444F]"
                    }`}
                  >
                    {pnlPositive ? "+" : ""}${bot.netPnl.toFixed(2)}
                    <span className="text-[10px] font-normal text-[#64748B] ml-1.5">
                      ({bot.totalTrades}tr)
                    </span>
                  </div>
                </div>

                <BotSparkline
                  points={bot.sparklineHistory}
                  positive={pnlPositive}
                />
              </div>

              {/* Row 4: Controls */}
              <div className="flex items-center justify-between gap-1.5 pt-0.5">
                <button
                  onClick={() => onToggleBot(bot)}
                  disabled={busyAction !== null}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded text-xs font-semibold transition ${
                    isRunning
                      ? "bg-[#FF444F]/15 text-[#FF444F] border border-[#FF444F]/35 hover:bg-[#FF444F]/25"
                      : "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/35 hover:bg-[#00E599]/25"
                  }`}
                >
                  {isRunning ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span>Disarm</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      <span>
                        {bot.autoCalibrate && autoCalibrateArmed
                          ? "Arm + Auto-Cal"
                          : "Arm Bot"}
                      </span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => onManualExecuteBot(bot.botCode)}
                  disabled={busyAction !== null}
                  title="Execute 1 instant contract with this bot now"
                  className="px-2.5 py-1.5 rounded text-xs font-mono bg-[#151C28] text-[#CBD5E1] border border-[#1E293B] hover:border-[#00E599]/50 hover:text-[#00E599] transition"
                >
                  Fire 1x
                </button>

                <button
                  onClick={() => openEditor(bot)}
                  title="Customize Bot Parameters & AI Calibration"
                  className="p-1.5 rounded bg-[#151C28] text-[#94A3B8] border border-[#1E293B] hover:text-[#38BDF8] hover:border-[#38BDF8]/50 transition"
                >
                  <Sliders className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bot Parameter & Calibration Modal */}
      {editingBot && formState && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg max-w-xl w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#1E293B] bg-[#0B0F16] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 text-[#38BDF8] font-mono text-xs font-bold">
                  {editingBot.botCode}
                </span>
                <h3 className="font-display text-sm font-bold text-[#F1F5F9]">
                  Customize Bot Parameters &amp; Auto-Calibration
                </h3>
              </div>
              <button
                onClick={() => setEditingBot(null)}
                className="text-[#94A3B8] hover:text-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded bg-[#080B10] border border-[#1E293B] text-[#94A3B8] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[#CBD5E1] font-medium">
                    {editingBot.strategySummary}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-1">
                    Sharpe {editingBot.sharpeScore} • Gen #
                    {editingBot.aiParameters?.calibrationGeneration ?? 1} •
                    Auto-Cal Runs: {editingBot.autoCalibratedCount ?? 0} • Est.
                    Payout{" "}
                    {getContractPayoutPct(
                      formState.contractType,
                      formState.barrierPrediction
                        ? Number(formState.barrierPrediction)
                        : null,
                      formState.symbol
                    )}
                    %
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await onCalibrateScope("SINGLE_BOT", editingBot.botCode);
                    setEditingBot(null);
                  }}
                  className="shrink-0 flex items-center gap-1 px-3 py-1.5 rounded bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40 hover:bg-[#38BDF8]/25 font-semibold"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Recalibrate</span>
                </button>
              </div>

              <label className="flex items-center justify-between p-3 rounded bg-[#111824] border border-[#38BDF8]/35 cursor-pointer">
                <div>
                  <div className="font-semibold text-[#F1F5F9]">
                    Auto-Calibrate When Armed
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Automatically calibrates barrier, multiplier &amp; threshold on arm, periodic timer &amp; loss streaks.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={formState.autoCalibrate}
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      autoCalibrate: e.target.checked,
                    })
                  }
                  className="accent-[#00E599] w-4 h-4"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[#94A3B8] mb-1">Bot Name</label>
                  <input
                    type="text"
                    value={formState.name}
                    onChange={(e) =>
                      setFormState({ ...formState, name: e.target.value })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 text-[#F1F5F9]"
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Synthetic Index
                  </label>
                  <select
                    value={formState.symbol}
                    onChange={(e) =>
                      setFormState({ ...formState, symbol: e.target.value })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  >
                    {DERIV_SYMBOLS.map((s) => (
                      <option key={s.symbol} value={s.symbol}>
                        {s.shortLabel} — {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Deriv Contract Type
                  </label>
                  <select
                    value={formState.contractType}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        contractType: e.target.value,
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  >
                    <option value="DIGITOVER">DIGITOVER (Digit Over)</option>
                    <option value="DIGITUNDER">DIGITUNDER (Digit Under)</option>
                    <option value="DIGITDIFF">DIGITDIFF (Digit Differs)</option>
                    <option value="DIGITMATCH">DIGITMATCH (Digit Matches)</option>
                    <option value="DIGITEVEN">DIGITEVEN (Even Parity)</option>
                    <option value="DIGITODD">DIGITODD (Odd Parity)</option>
                    <option value="CALL">CALL (Rise / Boom Spike)</option>
                    <option value="PUT">PUT (Fall / Crash Drop)</option>
                    <option value="ACCU">ACCU (Accumulator Growth)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Prediction / Barrier (0–9)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={9}
                    value={formState.barrierPrediction}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        barrierPrediction: e.target.value,
                      })
                    }
                    placeholder="None for Rise/Fall/Parity"
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Tick Duration (Ticks — Uncapped)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    value={formState.tickDuration}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        tickDuration: Number(e.target.value),
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Base Stake ($ USD — Uncapped)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.35"
                    value={formState.baseStake}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        baseStake: Number(e.target.value),
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Staking Recovery Method
                  </label>
                  <select
                    value={formState.stakingMethod}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        stakingMethod: e.target.value,
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  >
                    <option value="FLAT">FLAT (Fixed Stake)</option>
                    <option value="MARTINGALE">MARTINGALE (Geometric)</option>
                    <option value="DALEMBERT">DALEMBERT (Linear Unit)</option>
                    <option value="OSCARS_GRIND">OSCARS_GRIND (Cycle +1)</option>
                    <option value="KELLY_FRACTIONAL">KELLY_FRACTIONAL (AI Edge)</option>
                    <option value="COMPOUND_WIN">COMPOUND_WIN (Anti-Martingale)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Recovery Multiplier (Uncapped)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1.0"
                    value={formState.martingaleMultiplier}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        martingaleMultiplier: Number(e.target.value),
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] mb-1">
                    Min AI Confidence Gate (0–100%)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    max="100"
                    value={formState.entryThreshold}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        entryThreshold: Number(e.target.value),
                      })
                    }
                    className="w-full bg-[#151C28] border border-[#1E293B] rounded px-3 py-2 font-mono text-[#F1F5F9]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setEditingBot(null)}
                  className="px-4 py-2 rounded bg-[#151C28] text-[#94A3B8] hover:text-[#F1F5F9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-4 py-2 rounded bg-[#00E599] text-[#04120C] font-semibold hover:bg-[#00E599]/90"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Bot Configuration</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
