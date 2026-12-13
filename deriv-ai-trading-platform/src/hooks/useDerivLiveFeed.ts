"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { SYMBOL_MAP, DERIV_SYMBOLS } from "@/lib/deriv-markets";
import {
  type TickPoint,
  type DigitTelemetry,
  type TechnicalTelemetry,
  extractLastDigit,
  generateDeterministicTicks,
  generateSyntheticTicks,
  stepNextSyntheticTick,
  analyzeDigitTelemetry,
  analyzeTechnicalRegime,
} from "@/lib/quant-engine";

export interface DerivAuthInfo {
  authorized: boolean;
  loginid?: string;
  currency?: string;
  balance?: number;
  isVirtual?: boolean;
  error?: string;
}

export function useDerivLiveFeed(params: {
  selectedSymbol: string;
  feedSource: string; // "DERIV_WS_HYBRID" | "QUANT_SIMULATOR"
  derivAppId?: string;
  apiToken?: string;
}) {
  const {
    selectedSymbol,
    feedSource,
    derivAppId = "1089",
    apiToken = "",
  } = params;

  // Deterministic SSR-safe initial ticks eliminate React hydration mismatch errors
  const [ticks, setTicks] = useState<TickPoint[]>(() =>
    generateDeterministicTicks(selectedSymbol, 120)
  );
  const [wsConnected, setWsConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState(24);
  const [liveQuotesMap, setLiveQuotesMap] = useState<Record<string, number>>(
    () => {
      const initial: Record<string, number> = {};
      for (const s of DERIV_SYMBOLS) {
        initial[s.symbol] = s.basePrice;
      }
      return initial;
    }
  );
  const [authInfo, setAuthInfo] = useState<DerivAuthInfo>({
    authorized: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const lastWsTickAtRef = useRef<number>(0);
  const prevSymbolRef = useRef<string>(selectedSymbol);

  // Seed fresh ticks on client when symbol changes
  useEffect(() => {
    const seeded =
      prevSymbolRef.current === selectedSymbol
        ? generateDeterministicTicks(selectedSymbol, 120)
        : generateSyntheticTicks(selectedSymbol, 120);
    prevSymbolRef.current = selectedSymbol;
    setTicks(seeded);
    const latest = seeded[seeded.length - 1];
    if (latest) {
      setLiveQuotesMap((prev) => ({
        ...prev,
        [selectedSymbol]: latest.quote,
      }));
    }
  }, [selectedSymbol]);

  // Connect to Deriv WebSocket when feedSource === "DERIV_WS_HYBRID"
  useEffect(() => {
    if (feedSource !== "DERIV_WS_HYBRID") {
      setWsConnected(false);
      if (wsRef.current) {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.close();
        }
        wsRef.current = null;
      }
      return;
    }

    let isMounted = true;
    const spec = SYMBOL_MAP[selectedSymbol] ?? DERIV_SYMBOLS[4];
    const trimmedAppId = derivAppId.trim();
    const cleanAppId = /^\d{1,10}$/.test(trimmedAppId) ? trimmedAppId : "1089";

    try {
      const ws = new WebSocket(
        `wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(cleanAppId)}`
      );
      wsRef.current = ws;
      const connectStart = performance.now();

      ws.onopen = () => {
        if (!isMounted) {
          ws.close();
          return;
        }
        setWsConnected(true);
        setLatencyMs(
          Math.max(12, Math.round(performance.now() - connectStart))
        );

        if (apiToken.trim()) {
          ws.send(JSON.stringify({ authorize: apiToken.trim() }));
        }

        ws.send(
          JSON.stringify({
            ticks_history: selectedSymbol,
            adjust_start_time: 1,
            count: 120,
            end: "latest",
            style: "ticks",
            subscribe: 1,
          })
        );
      };

      ws.onmessage = (event) => {
        if (!isMounted) return;
        try {
          const msg = JSON.parse(event.data);

          if (msg.msg_type === "authorize") {
            if (msg.error) {
              setAuthInfo({
                authorized: false,
                error: msg.error.message || "Invalid Deriv API token",
              });
            } else if (msg.authorize) {
              setAuthInfo({
                authorized: true,
                loginid: msg.authorize.loginid,
                currency: msg.authorize.currency,
                balance: Number(msg.authorize.balance),
                isVirtual: Boolean(msg.authorize.is_virtual),
              });
            }
          }

          if (msg.msg_type === "history" && msg.history?.prices) {
            const prices: number[] = msg.history.prices.map(Number);
            const times: number[] = msg.history.times.map(Number);
            const parsed: TickPoint[] = prices.map((q, idx) => {
              const prev = idx > 0 ? prices[idx - 1] : q;
              const pctJump = Math.abs((q - prev) / Math.max(1, prev));
              return {
                epoch: times[idx] ?? Math.floor(Date.now() / 1000),
                quote: q,
                digit: extractLastDigit(q, spec.pipSize),
                isSpike: pctJump > 0.0045,
              };
            });
            if (parsed.length > 10) {
              lastWsTickAtRef.current = Date.now();
              setTicks(parsed.slice(-140));
              const lastQ = parsed[parsed.length - 1].quote;
              setLiveQuotesMap((prev) => ({
                ...prev,
                [selectedSymbol]: lastQ,
              }));
            }
          } else if (msg.msg_type === "tick" && msg.tick) {
            const q = Number(msg.tick.quote);
            const ep = Number(msg.tick.epoch);
            const pip = Number(msg.tick.pip_size ?? spec.pipSize);
            lastWsTickAtRef.current = Date.now();

            setTicks((prev) => {
              const lastPrev = prev[prev.length - 1]?.quote ?? q;
              const isSpike =
                Math.abs((q - lastPrev) / Math.max(1, lastPrev)) > 0.0045;
              const nextPoint: TickPoint = {
                epoch: ep,
                quote: q,
                digit: extractLastDigit(q, pip),
                isSpike,
              };
              return [...prev.slice(-139), nextPoint];
            });

            setLiveQuotesMap((prev) => ({
              ...prev,
              [selectedSymbol]: q,
            }));
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        if (isMounted) setWsConnected(false);
      };

      ws.onclose = () => {
        if (isMounted) setWsConnected(false);
      };

      return () => {
        isMounted = false;
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    } catch {
      setWsConnected(false);
      return;
    }
  }, [selectedSymbol, feedSource, derivAppId, apiToken]);

  // Background multi-symbol quote updater & zero-downtime fallback tick engine
  useEffect(() => {
    const timer = setInterval(() => {
      setLiveQuotesMap((prev) => {
        const next = { ...prev };
        for (const symSpec of DERIV_SYMBOLS) {
          if (
            symSpec.symbol === selectedSymbol &&
            wsConnected &&
            Date.now() - lastWsTickAtRef.current < 2800
          ) {
            continue;
          }
          const stepped = stepNextSyntheticTick(
            symSpec.symbol,
            prev[symSpec.symbol] ?? symSpec.basePrice
          );
          next[symSpec.symbol] = stepped.quote;
        }
        return next;
      });

      if (
        feedSource === "QUANT_SIMULATOR" ||
        !wsConnected ||
        Date.now() - lastWsTickAtRef.current >= 2600
      ) {
        setTicks((prev) => {
          const anchor =
            prev[prev.length - 1]?.quote ??
            SYMBOL_MAP[selectedSymbol]?.basePrice ??
            1000;
          const nextPt = stepNextSyntheticTick(selectedSymbol, anchor);
          return [...prev.slice(-139), nextPt];
        });
      }
    }, 1100);

    return () => clearInterval(timer);
  }, [selectedSymbol, feedSource, wsConnected]);

  const injectSpikeTest = useCallback(() => {
    setTicks((prev) => {
      const spec = SYMBOL_MAP[selectedSymbol] ?? DERIV_SYMBOLS[4];
      const last = prev[prev.length - 1]?.quote ?? spec.basePrice;
      const dir = spec.spikeDirection === "DOWN" ? -1 : 1;
      const jumped = Number((last * (1 + dir * 0.0085)).toFixed(spec.pipSize));
      const pt: TickPoint = {
        epoch: Math.floor(Date.now() / 1000),
        quote: jumped,
        digit: extractLastDigit(jumped, spec.pipSize),
        isSpike: true,
      };
      setLiveQuotesMap((m) => ({ ...m, [selectedSymbol]: jumped }));
      return [...prev.slice(-139), pt];
    });
  }, [selectedSymbol]);

  const digitTelemetry: DigitTelemetry = analyzeDigitTelemetry(ticks, 100);
  const techTelemetry: TechnicalTelemetry = analyzeTechnicalRegime(
    ticks,
    selectedSymbol
  );

  return {
    ticks,
    wsConnected,
    latencyMs,
    liveQuotesMap,
    authInfo,
    digitTelemetry,
    techTelemetry,
    injectSpikeTest,
  };
}
