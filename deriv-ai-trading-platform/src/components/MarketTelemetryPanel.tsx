"use client";

import React from "react";
import { DERIV_SYMBOLS, SYMBOL_MAP } from "@/lib/deriv-markets";
import type {
  TickPoint,
  DigitTelemetry,
  TechnicalTelemetry,
} from "@/lib/quant-engine";
import { Activity, Zap, Radio, TrendingUp, BarChart3 } from "lucide-react";

interface MarketTelemetryPanelProps {
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  ticks: TickPoint[];
  digitTelemetry: DigitTelemetry;
  techTelemetry: TechnicalTelemetry;
  wsConnected: boolean;
  feedSource: string;
  latencyMs: number;
  onToggleFeedSource: (next: string) => void;
  onInjectSpike: () => void;
}

export function MarketTelemetryPanel({
  selectedSymbol,
  onSelectSymbol,
  ticks,
  digitTelemetry,
  techTelemetry,
  wsConnected,
  feedSource,
  latencyMs,
  onToggleFeedSource,
  onInjectSpike,
}: MarketTelemetryPanelProps) {
  const spec = SYMBOL_MAP[selectedSymbol] ?? DERIV_SYMBOLS[4];
  const latestTick = ticks[ticks.length - 1];
  const prevTick = ticks[ticks.length - 2];
  const delta = latestTick && prevTick ? latestTick.quote - prevTick.quote : 0;
  const isUp = delta >= 0;

  // Prepare SVG chart coordinates over last 70 ticks
  const chartTicks = ticks.slice(-70);
  const quotes = chartTicks.map((t) => t.quote);
  const minQ = Math.min(...quotes, latestTick?.quote ?? 0);
  const maxQ = Math.max(...quotes, latestTick?.quote ?? 1);
  const rangeQ = Math.max(0.0001, maxQ - minQ);

  const svgW = 680;
  const svgH = 185;
  const padY = 16;

  const toX = (i: number) =>
    chartTicks.length <= 1
      ? 0
      : Number(((i / (chartTicks.length - 1)) * svgW).toFixed(1));
  const toY = (q: number) =>
    Number(
      (
        svgH -
        padY -
        ((q - minQ) / rangeQ) * (svgH - padY * 2)
      ).toFixed(1)
    );

  const linePoints = chartTicks
    .map((t, idx) => `${toX(idx)},${toY(t.quote)}`)
    .join(" ");

  const areaPoints =
    chartTicks.length > 1
      ? `0,${svgH} ${linePoints} ${svgW},${svgH}`
      : "";

  // Compute EMA-9 overlay line
  const ema9Points: string[] = [];
  if (chartTicks.length > 1) {
    const k = 2 / 10;
    let ema = chartTicks[0].quote;
    chartTicks.forEach((t, idx) => {
      ema = t.quote * k + ema * (1 - k);
      ema9Points.push(`${toX(idx)},${toY(ema)}`);
    });
  }

  const recentDigits = ticks.slice(-18);

  return (
    <div className="bg-[#0F141C] border border-[#1E293B] rounded-lg overflow-hidden">
      {/* Top Symbol & Feed Strip */}
      <div className="px-4 py-3 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3 bg-[#0B0F16]">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
            <Activity className="w-3.5 h-3.5 text-[#00E599]" />
            <span>Synthetic Stream</span>
          </div>

          <select
            value={selectedSymbol}
            onChange={(e) => onSelectSymbol(e.target.value)}
            aria-label="Select Deriv Synthetic Index"
            className="bg-[#151C28] border border-[#1E293B] hover:border-[#38BDF8]/60 text-[#F1F5F9] text-xs font-mono font-semibold rounded px-2.5 py-1.5 focus:outline-none focus:border-[#00E599]"
          >
            <optgroup label="Volatility Indices (2s)">
              {DERIV_SYMBOLS.filter((s) => s.group === "VOLATILITY").map(
                (s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.shortLabel} — {s.label}
                  </option>
                )
              )}
            </optgroup>
            <optgroup label="Volatility Indices (1s High-Speed)">
              {DERIV_SYMBOLS.filter((s) => s.group === "VOLATILITY_1S").map(
                (s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.shortLabel} — {s.label}
                  </option>
                )
              )}
            </optgroup>
            <optgroup label="Boom & Crash Spike Indices">
              {DERIV_SYMBOLS.filter((s) => s.group === "BOOM_CRASH").map(
                (s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.shortLabel} — {s.label}
                  </option>
                )
              )}
            </optgroup>
            <optgroup label="Jump Indices">
              {DERIV_SYMBOLS.filter((s) => s.group === "JUMP").map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.shortLabel} — {s.label}
                </option>
              ))}
            </optgroup>
          </select>

          {/* Quick Popular Index Pills */}
          <div className="hidden xl:flex items-center gap-1">
            {["R_100", "R_75", "1HZ100V", "BOOM1000", "CRASH500", "JD50"].map(
              (sym) => {
                const active = selectedSymbol === sym;
                return (
                  <button
                    key={sym}
                    onClick={() => onSelectSymbol(sym)}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-medium transition ${
                      active
                        ? "bg-[#00E599]/15 text-[#00E599] border border-[#00E599]/40"
                        : "bg-[#151C28] text-[#94A3B8] border border-transparent hover:text-[#F1F5F9]"
                    }`}
                  >
                    {SYMBOL_MAP[sym]?.shortLabel ?? sym}
                  </button>
                );
              }
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              onToggleFeedSource(
                feedSource === "DERIV_WS_HYBRID"
                  ? "QUANT_SIMULATOR"
                  : "DERIV_WS_HYBRID"
              )
            }
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono border border-[#1E293B] bg-[#151C28] hover:border-[#38BDF8]/50 transition"
            title="Switch between Live Deriv WebSocket + Fallback and Deterministic Quant Simulator"
          >
            <Radio
              className={`w-3 h-3 ${
                wsConnected && feedSource === "DERIV_WS_HYBRID"
                  ? "text-[#00E599] animate-pulse-fast"
                  : "text-[#38BDF8]"
              }`}
            />
            <span className="text-[#F1F5F9]">
              {wsConnected && feedSource === "DERIV_WS_HYBRID"
                ? `DERIV LIVE WS (${latencyMs}ms)`
                : feedSource === "DERIV_WS_HYBRID"
                ? "HYBRID STREAM (SYNC)"
                : "QUANT SIMULATOR"}
            </span>
          </button>

          <button
            onClick={onInjectSpike}
            className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-mono bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30 hover:bg-[#F59E0B]/20 transition"
            title="Stress-test AI Regime & Volatility Protection by injecting a synthetic spike"
          >
            <Zap className="w-3 h-3" />
            <span>Stress Spike</span>
          </button>
        </div>
      </div>

      {/* Main Split: Left Price/Chart, Right 0-9 Digit Histogram & AI Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#1E293B]">
        {/* Left 7 Cols: Live Quote + SVG Tick Stream + Rolling Digit Tape */}
        <div className="lg:col-span-7 p-4 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#94A3B8]">
                  {spec.label}
                </span>
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded ${
                    techTelemetry.volatilityRegime === "EXTREME_SPIKE"
                      ? "bg-[#FF444F]/20 text-[#FF444F]"
                      : techTelemetry.volatilityRegime === "HIGH"
                      ? "bg-[#F59E0B]/20 text-[#F59E0B]"
                      : "bg-[#00E599]/15 text-[#00E599]"
                  }`}
                >
                  {techTelemetry.regime}
                </span>
              </div>
              <div className="flex items-baseline gap-3 mt-0.5">
                <span
                  className={`text-2xl sm:text-3xl font-mono font-bold tabular-nums tracking-tight ${
                    isUp ? "text-[#00E599]" : "text-[#FF444F]"
                  }`}
                >
                  {latestTick
                    ? latestTick.quote.toFixed(spec.pipSize)
                    : spec.basePrice.toFixed(spec.pipSize)}
                </span>
                <span
                  className={`text-xs font-mono tabular-nums font-semibold ${
                    isUp ? "text-[#00E599]" : "text-[#FF444F]"
                  }`}
                >
                  {isUp ? "+" : ""}
                  {delta.toFixed(spec.pipSize)}
                </span>
                <span className="px-2 py-0.5 rounded bg-[#151C28] border border-[#1E293B] text-xs font-mono tabular-nums text-[#38BDF8]">
                  LAST DIGIT:{" "}
                  <strong className="text-[#F1F5F9]">
                    {latestTick?.digit ?? 0}
                  </strong>
                </span>
              </div>
            </div>

            {/* Key Technical Micro-Pills */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
              <div className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B]">
                <span className="text-[#64748B]">RSI(14): </span>
                <span
                  className={
                    techTelemetry.rsi14 > 70
                      ? "text-[#FF444F]"
                      : techTelemetry.rsi14 < 30
                      ? "text-[#00E599]"
                      : "text-[#F1F5F9]"
                  }
                >
                  {techTelemetry.rsi14}
                </span>
              </div>
              <div className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B]">
                <span className="text-[#64748B]">Z-SCORE: </span>
                <span className="text-[#38BDF8]">{techTelemetry.zScore}σ</span>
              </div>
              <div className="px-2 py-1 rounded bg-[#151C28] border border-[#1E293B]">
                <span className="text-[#64748B]">HURST: </span>
                <span className="text-[#F1F5F9]">
                  {techTelemetry.hurstExponent}
                </span>
              </div>
              {spec.group === "BOOM_CRASH" && (
                <div className="px-2 py-1 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/30 text-[#F59E0B]">
                  SPIKE HAZARD: {techTelemetry.spikeHazardPct}%
                </div>
              )}
            </div>
          </div>

          {/* Crisp SVG Tick & EMA-9 Chart */}
          <div className="relative w-full h-[185px] bg-[#080B10] border border-[#1E293B] rounded overflow-hidden">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              preserveAspectRatio="none"
              className="w-full h-full"
            >
              <defs>
                <linearGradient id="tickAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={isUp ? "#00E599" : "#38BDF8"}
                    stopOpacity="0.24"
                  />
                  <stop
                    offset="100%"
                    stopColor={isUp ? "#00E599" : "#38BDF8"}
                    stopOpacity="0.0"
                  />
                </linearGradient>
              </defs>

              {/* Subtle Horizontal Grid Lines */}
              {[0.25, 0.5, 0.75].map((r) => (
                <line
                  key={r}
                  x1={0}
                  y1={svgH * r}
                  x2={svgW}
                  y2={svgH * r}
                  stroke="#1E293B"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
              ))}

              {areaPoints && (
                <polygon points={areaPoints} fill="url(#tickAreaGrad)" />
              )}

              {/* EMA-9 Cyan Curve */}
              {ema9Points.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="1.3"
                  strokeDasharray="4 2"
                  points={ema9Points.join(" ")}
                />
              )}

              {/* Live Spot Curve */}
              {linePoints && (
                <polyline
                  fill="none"
                  stroke={isUp ? "#00E599" : "#FF444F"}
                  strokeWidth="2"
                  points={linePoints}
                />
              )}

              {/* Spike Markers */}
              {chartTicks.map((t, i) =>
                t.isSpike ? (
                  <circle
                    key={`${t.epoch}-${i}`}
                    cx={toX(i)}
                    cy={toY(t.quote)}
                    r="4"
                    fill="#F59E0B"
                    stroke="#080B10"
                    strokeWidth="1.5"
                  />
                ) : null
              )}
            </svg>

            <div className="absolute top-2 left-2.5 flex items-center gap-3 text-[10px] font-mono text-[#94A3B8]">
              <span className="flex items-center gap-1">
                <span className="w-2 h-0.5 bg-[#00E599] inline-block" /> Spot
                Stream (70t)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-0.5 bg-[#38BDF8] inline-block" /> EMA(9)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#F59E0B] inline-block" />{" "}
                Jump/Spike
              </span>
            </div>
            <div className="absolute top-2 right-2.5 text-[10px] font-mono tabular-nums text-[#64748B]">
              HI {maxQ.toFixed(spec.pipSize)} • LO {minQ.toFixed(spec.pipSize)}
            </div>
          </div>

          {/* Rolling Last 18 Digits Tape */}
          <div className="flex items-center gap-2 overflow-x-auto py-0.5">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#64748B] shrink-0">
              Digit Tape:
            </span>
            <div className="flex items-center gap-1">
              {recentDigits.map((pt, i) => {
                const isLatest = i === recentDigits.length - 1;
                const isHot = pt.digit === digitTelemetry.hottestDigit;
                const isCold = pt.digit === digitTelemetry.coldestDigit;
                return (
                  <span
                    key={`${pt.epoch}-${i}`}
                    className={`w-6 h-6 rounded flex items-center justify-center text-xs font-mono font-bold tabular-nums border transition ${
                      isLatest
                        ? "bg-[#00E599] text-[#04120C] border-[#00E599] scale-105"
                        : isHot
                        ? "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/40"
                        : isCold
                        ? "bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40"
                        : pt.digit % 2 === 0
                        ? "bg-[#151C28] text-[#E2E8F0] border-[#1E293B]"
                        : "bg-[#0B0F16] text-[#94A3B8] border-[#1E293B]"
                    }`}
                    title={`Tick Digit ${pt.digit} (${pt.digit % 2 === 0 ? "Even" : "Odd"})`}
                  >
                    {pt.digit}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 5 Cols: 0-9 Digit Distribution Histogram & Parity/Barrier Gauges */}
        <div className="lg:col-span-5 p-4 flex flex-col justify-between gap-3 bg-[#0C1017]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-[#38BDF8]" />
              <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F1F5F9]">
                Last-Digit Entropy Matrix ({digitTelemetry.sampleSize}t)
              </h3>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
              <span className="text-[#00E599]">
                HOT #{digitTelemetry.hottestDigit}
              </span>
              <span className="text-[#64748B]">•</span>
              <span className="text-[#38BDF8]">
                COLD #{digitTelemetry.coldestDigit}
              </span>
            </div>
          </div>

          {/* 10 Vertical Histogram Bars (Digits 0 to 9) */}
          <div className="grid grid-cols-10 gap-1.5 items-end h-[132px] pt-4 pb-1 px-2 bg-[#080B10] border border-[#1E293B] rounded relative">
            {/* 10% Uniform Expectation Reference Line */}
            <div
              className="absolute left-0 right-0 border-t border-dashed border-[#64748B]/50 pointer-events-none"
              style={{ bottom: "44%" }}
            />
            {digitTelemetry.percentages.map((pct, digit) => {
              const isHot = digit === digitTelemetry.hottestDigit;
              const isCold = digit === digitTelemetry.coldestDigit;
              const barHeight = Math.max(8, Math.min(100, pct * 4.2));
              return (
                <div
                  key={digit}
                  className="flex flex-col items-center justify-end h-full gap-1"
                >
                  <span className="text-[9px] font-mono tabular-nums text-[#94A3B8]">
                    {pct.toFixed(0)}%
                  </span>
                  <div className="w-full flex-1 flex items-end">
                    <div
                      style={{ height: `${barHeight}%` }}
                      className={`w-full rounded-t transition-all duration-300 ${
                        isHot
                          ? "bg-[#00E599]"
                          : isCold
                          ? "bg-[#38BDF8]"
                          : "bg-[#334155] hover:bg-[#475569]"
                      }`}
                    />
                  </div>
                  <span
                    className={`text-[11px] font-mono font-bold tabular-nums ${
                      isHot
                        ? "text-[#00E599]"
                        : isCold
                        ? "text-[#38BDF8]"
                        : "text-[#CBD5E1]"
                    }`}
                  >
                    {digit}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Parity & Barrier Skew Bars */}
          <div className="space-y-2 text-[11px] font-mono tabular-nums">
            <div>
              <div className="flex justify-between text-[#94A3B8] mb-1">
                <span>EVEN {digitTelemetry.evenPct}%</span>
                <span className="text-[#64748B]">PARITY SPLIT</span>
                <span>ODD {digitTelemetry.oddPct}%</span>
              </div>
              <div className="w-full h-2 rounded bg-[#1E293B] overflow-hidden flex">
                <div
                  style={{ width: `${digitTelemetry.evenPct}%` }}
                  className="bg-[#00E599] h-full transition-all duration-300"
                />
                <div
                  style={{ width: `${digitTelemetry.oddPct}%` }}
                  className="bg-[#38BDF8] h-full transition-all duration-300"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[#94A3B8] mb-1">
                <span>UNDER-5 {digitTelemetry.under5Pct}%</span>
                <span className="text-[#64748B]">BARRIER SKEW</span>
                <span>OVER-4 {digitTelemetry.over4Pct}%</span>
              </div>
              <div className="w-full h-2 rounded bg-[#1E293B] overflow-hidden flex">
                <div
                  style={{ width: `${digitTelemetry.under5Pct}%` }}
                  className="bg-[#F59E0B] h-full transition-all duration-300"
                />
                <div
                  style={{ width: `${digitTelemetry.over4Pct}%` }}
                  className="bg-[#00E599] h-full transition-all duration-300"
                />
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between text-[11px] text-[#94A3B8] border-t border-[#1E293B]">
              <span>
                Entropy:{" "}
                <strong className="text-[#F1F5F9]">
                  {digitTelemetry.entropy}
                </strong>
              </span>
              <span>
                Chi-Sq χ²:{" "}
                <strong className="text-[#38BDF8]">
                  {digitTelemetry.chiSquare}
                </strong>
              </span>
              <span className="flex items-center gap-1 text-[#00E599]">
                <TrendingUp className="w-3 h-3" />
                Slope {techTelemetry.emaSlopeBps}bps
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
