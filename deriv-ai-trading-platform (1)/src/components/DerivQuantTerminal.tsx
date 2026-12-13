"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import type {
  TradingAccountRow,
  DerivBotRow,
  RiskStrategyRow,
  AiCalibrationRow,
  TradingSignalRow,
  TradeExecutionRow,
} from "@/db/schema";
import { useDerivLiveFeed } from "@/hooks/useDerivLiveFeed";
import { MarketTelemetryPanel } from "./MarketTelemetryPanel";
import { BotFleetMatrix } from "./BotFleetMatrix";
import { AiCalibrationStudio } from "./AiCalibrationStudio";
import { BestSignalsScanner } from "./BestSignalsScanner";
import { RiskManagementPanel } from "./RiskManagementPanel";
import { LiveExecutionDock } from "./LiveExecutionDock";
import { DerivOrderBridgeModal } from "./DerivOrderBridgeModal";
import { executeBrowserDerivOrdersBatch } from "@/lib/deriv-browser-bridge";
import {
  Activity,
  Bot,
  BrainCircuit,
  Radar,
  ShieldCheck,
  Power,
  OctagonAlert,
  KeyRound,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ShieldAlert,
  Unlock,
} from "lucide-react";

export interface InitialTerminalSnapshot {
  account: TradingAccountRow;
  bots: DerivBotRow[];
  risk: RiskStrategyRow;
  calibrations: AiCalibrationRow[];
  signals: TradingSignalRow[];
  executions: TradeExecutionRow[];
}

type WorkspaceTab =
  | "COMMAND_DECK"
  | "BOT_FLEET_60"
  | "AI_CALIBRATION"
  | "BEST_SIGNALS"
  | "RISK_STRATEGY";

export function DerivQuantTerminal({
  initialData,
}: {
  initialData: InitialTerminalSnapshot;
}) {
  const [account, setAccount] = useState<TradingAccountRow>(
    initialData.account
  );
  const [bots, setBots] = useState<DerivBotRow[]>(initialData.bots);
  const [risk, setRisk] = useState<RiskStrategyRow>(initialData.risk);
  const [calibrations, setCalibrations] = useState<AiCalibrationRow[]>(
    initialData.calibrations
  );
  const [signals, setSignals] = useState<TradingSignalRow[]>(
    initialData.signals
  );
  const [executions, setExecutions] = useState<TradeExecutionRow[]>(
    initialData.executions
  );

  const [selectedBotCodes, setSelectedBotCodes] = useState<string[]>(() =>
    initialData.bots
      .filter((b) => b.status === "RUNNING" && b.autoCalibrate)
      .map((b) => b.botCode)
  );

  const [nextAutoCalSec, setNextAutoCalSec] = useState<number>(
    initialData.account.autoCalibrateIntervalSec || 25
  );
  const [cycleCount, setCycleCount] = useState<number>(0);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("COMMAND_DECK");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    text: string;
    tone: "emerald" | "cyan" | "amber" | "crimson";
  } | null>(null);
  const [cadenceMs, setCadenceMs] = useState<number>(3500);
  const [showApiModal, setShowApiModal] = useState<boolean>(false);
  const [sessionToken, setSessionToken] = useState<string>("");
  const sessionTokenRef = useRef<string>("");
  sessionTokenRef.current = sessionToken;

  const notify = useCallback(
    (
      text: string,
      tone: "emerald" | "cyan" | "amber" | "crimson" = "emerald"
    ) => {
      setToast({ text, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5200);
    return () => clearTimeout(t);
  }, [toast]);

  const {
    ticks,
    wsConnected,
    latencyMs,
    liveQuotesMap,
    digitTelemetry,
    techTelemetry,
    injectSpikeTest,
  } = useDerivLiveFeed({
    selectedSymbol: account.selectedSymbol,
    feedSource: account.feedSource,
    derivAppId: account.derivAppId,
  });

  const liveQuotesRef = useRef(liveQuotesMap);
  liveQuotesRef.current = liveQuotesMap;

  const runningBots = bots.filter((b) => b.status === "RUNNING");
  const runningBotsCount = runningBots.length;
  const armedAutoCalBots = runningBots.filter((b) => b.autoCalibrate);
  const armedAutoCalCount = armedAutoCalBots.length;

  const autoCalInFlightRef = useRef(false);
  const autotradeInFlightRef = useRef(false);

  // Restore AES-256-GCM encrypted Deriv API token into client memory on mount
  useEffect(() => {
    if (!initialData.account.hasEncryptedToken) return;
    let active = true;
    fetch("/api/deriv/bridge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RESTORE_SESSION_CREDENTIALS" }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.hasCredentials && d.apiToken) {
          setSessionToken(String(d.apiToken));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initialData.account.hasEncryptedToken]);

  const ensureBrowserTokenLoaded = useCallback(async (): Promise<string> => {
    if (sessionTokenRef.current.trim()) {
      return sessionTokenRef.current.trim();
    }
    const res = await fetch("/api/deriv/bridge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RESTORE_SESSION_CREDENTIALS" }),
    });
    const d = await res.json();
    if (d.hasCredentials && d.apiToken) {
      const tok = String(d.apiToken);
      setSessionToken(tok);
      return tok;
    }
    throw new Error(
      "No Deriv API token loaded. Open Deriv Live / Demo Bridge in the top bar to connect your token."
    );
  }, []);

  const runOrderExecutionFlow = useCallback(
    async (reqBody: Record<string, unknown>) => {
      const res = await fetch("/api/trades/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...reqBody,
          preferBrowserBridge: true,
          liveQuotes: liveQuotesRef.current,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Trade execution request failed");
      }

      const data = await res.json();

      // Browser-Direct Deriv WebSocket Execution Path (bypasses Cloudflare 520 server-IP blocks)
      if (
        data.requiresBrowserWsExecution &&
        Array.isArray(data.preparedOrders)
      ) {
        try {
          const token = await ensureBrowserTokenLoaded();
          const wsResult = await executeBrowserDerivOrdersBatch({
            token,
            appId: String(data.appId || account.derivAppId || "1089"),
            strictVrtcOnly: Boolean(data.strictVrtcGuard),
            orders: data.preparedOrders,
          });

          const commitRes = await fetch("/api/trades/execute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              phase: "COMMIT_BROWSER_LIVE_SETTLEMENTS",
              settlements: wsResult.settlements,
              finalBalance: wsResult.finalBalance,
            }),
          });
          return await commitRes.json();
        } catch (wsErr) {
          // Pause masterAutoTrade safely on live Deriv order rejection so it doesn't loop
          const pauseRes = await fetch("/api/terminal/state", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ masterAutoTrade: false }),
          });
          const pauseSnap = await pauseRes.json().catch(() => ({}));
          if (pauseSnap.account) setAccount(pauseSnap.account);

          const msg =
            wsErr instanceof Error
              ? `Deriv Live Order Error: ${wsErr.message}`
              : "Deriv Live WebSocket execution failed";
          return { halted: true, reason: msg };
        }
      }

      return data;
    },
    [account.derivAppId, ensureBrowserTokenLoaded]
  );

  // Background Periodic Auto-Calibration Runner for Selected Armed Bots
  const runPeriodicAutoCalibration = useCallback(async () => {
    if (autoCalInFlightRef.current) return;
    autoCalInFlightRef.current = true;
    try {
      const res = await fetch("/api/calibrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "SELECTED_ARMED",
          triggerType: "AUTO_PERIODIC",
          ticksAnalyzed: 1500,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.skipped) return;
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);
      if (data.calibration) {
        notify(
          `[AUTO-CAL] Recalibrated ${data.calibration.botsCalibratedCount} selected armed bot(s): Avg WR ${data.calibration.beforeWinRate}% → ${data.calibration.afterWinRate}%`,
          "cyan"
        );
      }
    } catch {
      // Resilient background loop
    } finally {
      autoCalInFlightRef.current = false;
    }
  }, [notify]);

  useEffect(() => {
    setNextAutoCalSec(account.autoCalibrateIntervalSec || 25);
  }, [account.autoCalibrateIntervalSec]);

  useEffect(() => {
    if (!account.autoCalibrateArmed || armedAutoCalCount === 0) {
      return;
    }

    const interval = setInterval(() => {
      setNextAutoCalSec((prev) => {
        if (prev <= 1) {
          void runPeriodicAutoCalibration();
          return account.autoCalibrateIntervalSec || 25;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [
    account.autoCalibrateArmed,
    account.autoCalibrateIntervalSec,
    armedAutoCalCount,
    runPeriodicAutoCalibration,
  ]);

  // Master Autotrading Cycle Execution
  const executeAutotradeCycle = useCallback(async () => {
    if (autotradeInFlightRef.current) return;
    autotradeInFlightRef.current = true;

    try {
      const data = await runOrderExecutionFlow({ mode: "AUTOTRADE_CYCLE" });
      if (data.account) setAccount(data.account);
      if (data.risk) setRisk(data.risk);
      if (data.bots) setBots(data.bots);
      if (data.executions) setExecutions(data.executions);
      if (data.signals) setSignals(data.signals);
      if (data.calibrations) setCalibrations(data.calibrations);

      if (typeof data.executedCount === "number" && data.executedCount > 0) {
        setCycleCount((c) => c + 1);
      }

      if (
        Array.isArray(data.reactiveAutoCalibrations) &&
        data.reactiveAutoCalibrations.length > 0
      ) {
        notify(
          `[AUTO-CAL REACTIVE] Adapted ${data.reactiveAutoCalibrations.join(", ")} live after loss step.`,
          "cyan"
        );
      }

      if (data.halted) {
        notify(
          data.reason ||
            "Autotrading paused. Check Deriv Order Bridge or Risk Strategy.",
          "crimson"
        );
      }
    } catch {
      // Keep cycle resilient
    } finally {
      autotradeInFlightRef.current = false;
    }
  }, [notify, runOrderExecutionFlow]);

  // Autotrading Heartbeat Timer + Immediate Kickoff Cycle
  useEffect(() => {
    if (
      !account.masterAutoTrade ||
      runningBotsCount === 0 ||
      risk.sessionLossLockTriggered ||
      risk.sessionProfitLockTriggered
    ) {
      return;
    }

    const immediateTimer = setTimeout(() => {
      void executeAutotradeCycle();
    }, 250);

    const interval = setInterval(() => {
      void executeAutotradeCycle();
    }, cadenceMs);

    return () => {
      clearTimeout(immediateTimer);
      clearInterval(interval);
    };
  }, [
    account.masterAutoTrade,
    runningBotsCount,
    risk.sessionLossLockTriggered,
    risk.sessionProfitLockTriggered,
    cadenceMs,
    executeAutotradeCycle,
  ]);

  // Handlers
  const handleUpdateAutoCalSettings = async (updates: {
    autoCalibrateArmed?: boolean;
    autoCalibrateIntervalSec?: number;
    autoCalibrateOnArm?: boolean;
    autoCalibrateLossTrigger?: number;
  }) => {
    setBusyAction("AUTOCAL_SETTINGS");
    try {
      const res = await fetch("/api/terminal/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (data.account) setAccount(data.account);
      if (typeof updates.autoCalibrateArmed === "boolean") {
        notify(
          updates.autoCalibrateArmed
            ? "Autonomous Auto-Calibration ENABLED for selected armed bots."
            : "Autonomous Auto-Calibration PAUSED.",
          updates.autoCalibrateArmed ? "cyan" : "amber"
        );
      } else {
        notify("Updated Auto-Calibration policy settings.", "cyan");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleMasterAutoTrade = async () => {
    setBusyAction("MASTER_AUTO");
    try {
      const nextState = !account.masterAutoTrade;
      if (nextState && runningBotsCount === 0) {
        const bootRes = await fetch("/api/bots", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            batchAction: "START_TOP_AI",
            count: Math.min(6, risk.maxConcurrentBots),
          }),
        });
        const bootData = await bootRes.json();
        if (bootData.calibrations) setCalibrations(bootData.calibrations);
      }

      const res = await fetch("/api/terminal/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ masterAutoTrade: nextState }),
      });
      const data = await res.json();
      if (data.account) setAccount(data.account);
      if (data.bots) setBots(data.bots);
      if (data.risk) setRisk(data.risk);
      if (data.calibrations) setCalibrations(data.calibrations);
      notify(
        nextState
          ? "Master Autotrading ARMED! Executing live cycles across armed bots."
          : "Master Autotrading set to STANDBY.",
        nextState ? "emerald" : "amber"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlockAndResumeAutoTrade = async () => {
    setBusyAction("UNLOCK_RISK");
    try {
      if (runningBotsCount === 0) {
        await fetch("/api/bots", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            batchAction: "START_TOP_AI",
            count: Math.min(6, risk.maxConcurrentBots),
          }),
        });
      }

      const res = await fetch("/api/risk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UNLOCK_CIRCUIT_BREAKER",
          resumeAutoTrade: true,
        }),
      });
      const data = await res.json();
      if (data.risk) setRisk(data.risk);
      if (data.account) setAccount(data.account);

      const stateRes = await fetch("/api/terminal/state");
      if (stateRes.ok) {
        const snap = await stateRes.json();
        if (snap.account) setAccount(snap.account);
        if (snap.bots) setBots(snap.bots);
        if (snap.risk) setRisk(snap.risk);
      }
      notify(
        "Circuit breaker unlocked & re-anchored! Master Autotrading RESUMED.",
        "emerald"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmergencyKillSwitch = async () => {
    setBusyAction("KILL_SWITCH");
    try {
      const res = await fetch("/api/terminal/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "KILL_SWITCH" }),
      });
      const data = await res.json();
      if (data.account) setAccount(data.account);
      if (data.bots) setBots(data.bots);
      notify(
        "EMERGENCY KILL SWITCH: All 60 bots disarmed & recovery steps cleared.",
        "crimson"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetSession = async () => {
    setBusyAction("RESET_SESSION");
    try {
      const res = await fetch("/api/terminal/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET_SESSION" }),
      });
      const data = await res.json();
      if (data.account) setAccount(data.account);
      if (data.bots) setBots(data.bots);
      if (data.risk) setRisk(data.risk);
      setCycleCount(0);
      notify("Session reset to $10,000.00 virtual equity.", "cyan");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectSymbol = async (symbol: string) => {
    setAccount((prev) => ({ ...prev, selectedSymbol: symbol }));
    await fetch("/api/terminal/state", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selectedSymbol: symbol }),
    });
  };

  const handleToggleFeedSource = async (feedSource: string) => {
    setAccount((prev) => ({ ...prev, feedSource }));
    await fetch("/api/terminal/state", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedSource }),
    });
    notify(
      feedSource === "DERIV_WS_HYBRID"
        ? "Switched to Live Deriv WebSocket + Hybrid Stream."
        : "Switched to Deterministic Quant Simulator.",
      "cyan"
    );
  };

  const handleToggleBot = async (bot: DerivBotRow) => {
    setBusyAction(bot.botCode);
    try {
      const nextStatus = bot.status === "RUNNING" ? "IDLE" : "RUNNING";
      const res = await fetch("/api/bots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botCode: bot.botCode, status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Unable to arm bot", "amber");
        return;
      }
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);

      if (nextStatus === "RUNNING") {
        if (!selectedBotCodes.includes(bot.botCode) && bot.autoCalibrate) {
          setSelectedBotCodes((prev) => [...prev, bot.botCode]);
        }
        if (data.autoCalibrated) {
          notify(
            `${bot.botCode} ARMED & AUTO-CALIBRATED: WR ${data.autoCalibrated.beforeWinRate}% → ${data.autoCalibrated.afterWinRate}% • Gate ${data.autoCalibrated.optimalEntryThreshold}%`,
            "emerald"
          );
        } else {
          notify(`${bot.botCode} (${bot.name}) ARMED.`, "emerald");
        }
      } else {
        notify(`${bot.botCode} (${bot.name}) DISARMED.`, "cyan");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleBotAutoCal = async (bot: DerivBotRow) => {
    setBusyAction(`AUTOCAL_${bot.botCode}`);
    try {
      const nextAutoCal = !bot.autoCalibrate;
      const shouldCalNow =
        nextAutoCal && bot.status === "RUNNING" && account.autoCalibrateArmed;
      const res = await fetch("/api/bots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botCode: bot.botCode,
          autoCalibrate: nextAutoCal,
          forceAutoCalibrate: shouldCalNow,
        }),
      });
      const data = await res.json();
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);

      if (nextAutoCal) {
        if (!selectedBotCodes.includes(bot.botCode)) {
          setSelectedBotCodes((prev) => [...prev, bot.botCode]);
        }
        if (data.autoCalibrated) {
          notify(
            `Auto-Calibration LOCKED & applied on armed ${bot.botCode}: WR ${data.autoCalibrated.beforeWinRate}% → ${data.autoCalibrated.afterWinRate}%`,
            "cyan"
          );
        } else {
          notify(
            `Auto-Calibration enabled for ${bot.botCode} (will auto-calibrate when armed).`,
            "cyan"
          );
        }
      } else {
        setSelectedBotCodes((prev) => prev.filter((c) => c !== bot.botCode));
        notify(`Auto-Calibration disabled for ${bot.botCode}.`, "amber");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleArmAndCalibrateBot = async (botCode: string) => {
    setBusyAction(`ARM_CAL_${botCode}`);
    try {
      const res = await fetch("/api/bots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botCode,
          status: "RUNNING",
          autoCalibrate: true,
          forceAutoCalibrate: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Unable to arm bot", "amber");
        return;
      }
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);
      if (!selectedBotCodes.includes(botCode)) {
        setSelectedBotCodes((prev) => [...prev, botCode]);
      }
      if (data.autoCalibrated) {
        notify(
          `${botCode} armed & auto-calibrated: WR ${data.autoCalibrated.beforeWinRate}% → ${data.autoCalibrated.afterWinRate}%`,
          "emerald"
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateBotConfig = async (
    botCode: string,
    updates: Record<string, unknown>
  ) => {
    setBusyAction(botCode);
    try {
      const res = await fetch("/api/bots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botCode, ...updates }),
      });
      const data = await res.json();
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);
      notify(`Saved custom parameters for ${botCode}.`, "emerald");
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchBots = async (
    batchAction: string,
    extra?: Record<string, unknown>
  ) => {
    setBusyAction("BATCH_BOTS");
    try {
      const res = await fetch("/api/bots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchAction, ...extra }),
      });
      const data = await res.json();
      if (data.bots) setBots(data.bots);
      if (data.risk) setRisk(data.risk);
      if (data.calibrations) setCalibrations(data.calibrations);

      if (batchAction === "ARM_AND_CALIBRATE_SELECTED") {
        if (data.autoCalibrated) {
          notify(
            `Armed & Auto-Calibrated ${data.autoCalibrated.botsCalibratedCount} selected bot(s): Avg WR ${data.autoCalibrated.beforeWinRate}% → ${data.autoCalibrated.afterWinRate}%`,
            "emerald"
          );
        } else {
          notify("Selected bots armed & locked for Auto-Calibration.", "emerald");
        }
      } else if (batchAction === "START_ALL_60") {
        if (Array.isArray(data.bots)) {
          setSelectedBotCodes(
            (data.bots as DerivBotRow[]).map((b) => b.botCode)
          );
        }
        notify(
          data.autoCalibrated
            ? `FULL FLEET DEPLOYED & AUTO-CALIBRATED (${data.autoCalibrated.botsCalibratedCount}/60 bots)!`
            : "FULL FLEET DEPLOYED: All 60 Deriv bots are now ARMED!",
          "emerald"
        );
      } else if (batchAction === "PAUSE_ALL") {
        notify("All armed bots paused.", "amber");
      } else {
        notify(
          data.autoCalibrated
            ? `Fleet deployed & auto-calibrated: Avg WR ${data.autoCalibrated.beforeWinRate}% → ${data.autoCalibrated.afterWinRate}%`
            : "Fleet deployment updated.",
          "emerald"
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCalibrate = async (params: {
    scope:
      | "SINGLE_BOT"
      | "CATEGORY_FLEET"
      | "ALL_60_BOTS"
      | "SELECTED_ARMED"
      | "ALL_ARMED";
    botCode?: string;
    category?: string;
    botCodes?: string[];
    ticksAnalyzed?: number;
  }) => {
    setBusyAction("CALIBRATE");
    try {
      const res = await fetch("/api/calibrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: params.scope,
          botCode: params.botCode,
          category: params.category,
          botCodes: params.botCodes,
          triggerType:
            params.scope === "SELECTED_ARMED" ? "AUTO_SELECTED_NOW" : "MANUAL",
          ticksAnalyzed: params.ticksAnalyzed ?? 1500,
        }),
      });
      const data = await res.json();
      if (data.skipped) {
        notify(data.error || "No armed bots selected to calibrate.", "amber");
        return;
      }
      if (data.bots) setBots(data.bots);
      if (data.calibrations) setCalibrations(data.calibrations);
      if (data.calibration) {
        notify(
          `AI Calibration applied (${data.calibration.botsCalibratedCount} bot${data.calibration.botsCalibratedCount > 1 ? "s" : ""}): WR ${data.calibration.beforeWinRate}% → ${data.calibration.afterWinRate}%`,
          "cyan"
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualExecuteBot = async (botCode: string) => {
    setBusyAction(`EXEC_${botCode}`);
    try {
      const data = await runOrderExecutionFlow({
        mode: "SINGLE_BOT",
        botCode,
      });
      if (data.account) setAccount(data.account);
      if (data.risk) setRisk(data.risk);
      if (data.bots) setBots(data.bots);
      if (data.executions) setExecutions(data.executions);
      if (data.calibrations) setCalibrations(data.calibrations);

      const tr = data.newTrades?.[0];
      if (tr) {
        const recalSuffix =
          Array.isArray(data.reactiveAutoCalibrations) &&
          data.reactiveAutoCalibrations.includes(botCode)
            ? " • [AUTO-RECALIBRATED]"
            : "";
        notify(
          `${tr.botCode} settled ${tr.directionLabel} on ${tr.symbol}: ${tr.won ? "WON" : "LOST"} (${tr.won ? "+" : ""}$${tr.pnl.toFixed(2)})${recalSuffix}`,
          tr.won ? "emerald" : "amber"
        );
      } else if (data.reason) {
        notify(data.reason, "crimson");
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Execution failed", "crimson");
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanSignals = async () => {
    setBusyAction("SCAN_SIGNALS");
    try {
      const res = await fetch("/api/signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SCAN_FRESH" }),
      });
      const data = await res.json();
      if (data.signals) setSignals(data.signals);
      notify(
        "Scanned all 18 Deriv Synthetic Indices — fresh signals ranked by AI edge.",
        "cyan"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleOneClickTradeSignal = async (signalId: number, stake: number) => {
    setBusyAction("SIGNAL_TRADE");
    try {
      const data = await runOrderExecutionFlow({
        mode: "SIGNAL_ONE_CLICK",
        signalId,
        stake,
      });
      if (data.account) setAccount(data.account);
      if (data.risk) setRisk(data.risk);
      if (data.bots) setBots(data.bots);
      if (data.executions) setExecutions(data.executions);
      if (data.signals) setSignals(data.signals);

      const tr = data.newTrades?.[0];
      if (tr) {
        notify(
          `1-Click Signal ${tr.directionLabel} (${tr.symbol}): ${tr.won ? "WON" : "LOST"} ${tr.won ? "+" : ""}$${tr.pnl.toFixed(2)}`,
          tr.won ? "emerald" : "amber"
        );
      } else if (data.reason) {
        notify(data.reason, "crimson");
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Signal execution failed", "crimson");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRouteSignalToBot = async (signalId: number) => {
    setBusyAction("ROUTE_SIGNAL");
    try {
      const res = await fetch("/api/signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ROUTE_TO_BOT", signalId }),
      });
      const data = await res.json();
      if (data.bots) setBots(data.bots);
      notify(
        `Signal routed to ${data.routedTo} (${data.started ? "Bot Armed" : "Configured"}).`,
        "emerald"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyRiskPreset = async (presetId: string) => {
    setBusyAction("RISK_PRESET");
    try {
      const res = await fetch("/api/risk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId }),
      });
      const data = await res.json();
      if (data.risk) setRisk(data.risk);
      if (data.bots) setBots(data.bots);
      notify(`Applied Risk Strategy Preset: ${presetId}`, "emerald");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCustomRisk = async (updates: Record<string, unknown>) => {
    setBusyAction("RISK_CUSTOM");
    try {
      const res = await fetch("/api/risk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (data.risk) setRisk(data.risk);
      if (data.bots) setBots(data.bots);
      notify(
        "Custom Risk Guardrails persisted & enforced across fleet.",
        "emerald"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlockCircuitBreaker = async () => {
    setBusyAction("UNLOCK_RISK");
    try {
      const res = await fetch("/api/risk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UNLOCK_CIRCUIT_BREAKER" }),
      });
      const data = await res.json();
      if (data.risk) setRisk(data.risk);
      notify(
        "Circuit breaker unlocked & PnL window re-anchored. Ready for trading.",
        "cyan"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const pnlPositive = account.sessionPnl >= 0;
  const circuitLocked =
    risk.sessionLossLockTriggered || risk.sessionProfitLockTriggered;

  const topDeckBots = [...bots]
    .sort((a, b) => {
      if (a.status === "RUNNING" && b.status !== "RUNNING") return -1;
      if (b.status === "RUNNING" && a.status !== "RUNNING") return 1;
      return b.aiConfidence - a.aiConfidence;
    })
    .slice(0, 8);

  return (
    <div className="min-h-screen flex flex-col bg-[#080B10] text-[#F1F5F9]">
      {/* Persistent Top Institutional Command Bar */}
      <header className="sticky top-0 z-40 bg-[#0B0F16]/95 backdrop-blur-md border-b border-[#1E293B] px-4 py-2.5">
        <div className="max-w-[1680px] mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Brand & Deriv Connection Pill */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded bg-gradient-to-br from-[#00E599] to-[#38BDF8] flex items-center justify-center text-[#04120C] font-display font-bold text-sm shadow">
                NX
              </div>
              <div>
                <div className="font-display text-sm font-bold tracking-tight text-[#F1F5F9] flex items-center gap-1.5">
                  <span>NEXUS // DERIV QUANT60</span>
                  <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#151C28] border border-[#1E293B] text-[10px] font-mono text-[#38BDF8]">
                    v4.4 AUTO-CAL
                  </span>
                </div>
                <div className="text-[10px] font-mono text-[#64748B]">
                  60-BOT SYNTHETIC AUTOTRADER &amp; ADAPTIVE AI CALIBRATION
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowApiModal(true)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-mono font-semibold border transition ${
                account.executionMode === "DERIV_LIVE_WS"
                  ? "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/50 shadow-[0_0_12px_rgba(0,229,153,0.18)]"
                  : "bg-[#151C28] text-[#38BDF8] border-[#38BDF8]/40 hover:bg-[#38BDF8]/15"
              }`}
              title="Open Real Deriv API Order Bridge & AES-256-GCM Token Vault"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {account.executionMode === "DERIV_LIVE_WS"
                  ? `DERIV ${account.derivIsVirtual ? "DEMO" : "LIVE"}: ${account.derivLoginId}`
                  : account.hasEncryptedToken
                  ? `VAULT (${account.derivLoginId}) • SIM`
                  : "CONNECT DERIV LIVE / DEMO"}
              </span>
            </button>
          </div>

          {/* Center Equity, Session PnL, Fleet & Risk Status */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-5 font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-[#64748B] uppercase">
                Account Equity
              </div>
              <div className="text-sm sm:text-base font-bold text-[#F1F5F9]">
                $
                {account.balance.toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>

            <div className="h-7 w-px bg-[#1E293B]" />

            <div>
              <div className="text-[10px] text-[#64748B] uppercase">
                Session Net P&amp;L
              </div>
              <div
                className={`text-sm sm:text-base font-bold ${
                  pnlPositive ? "text-[#00E599]" : "text-[#FF444F]"
                }`}
              >
                {pnlPositive ? "+" : ""}${account.sessionPnl.toFixed(2)}
              </div>
            </div>

            <div className="hidden sm:block h-7 w-px bg-[#1E293B]" />

            <div className="hidden sm:block">
              <div className="text-[10px] text-[#64748B] uppercase">
                Armed Fleet
              </div>
              <div className="text-sm font-bold text-[#38BDF8]">
                {runningBotsCount}{" "}
                <span className="text-[#64748B] text-xs">/ 60 BOTS</span>
              </div>
            </div>

            <div className="hidden xl:block h-7 w-px bg-[#1E293B]" />

            <div className="hidden xl:block">
              <div className="text-[10px] text-[#64748B] uppercase">
                Risk Shield
              </div>
              <div
                className={`text-xs font-bold ${
                  circuitLocked ? "text-[#FF444F]" : "text-[#00E599]"
                }`}
              >
                {circuitLocked
                  ? "CIRCUIT LOCKED"
                  : risk.maxDailyLoss <= 0 &&
                    risk.dailyTakeProfit <= 0 &&
                    risk.maxDrawdownPct <= 0 &&
                    risk.maxStakeCap <= 0
                  ? "UNLIMITED (NO CAPS)"
                  : `OK (DD ${risk.currentDrawdownPct}%)`}
              </div>
            </div>
          </div>

          {/* Auto-Calibrate Armed Toggle + Master Autotrading Arm + Emergency Kill Switch */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() =>
                handleUpdateAutoCalSettings({
                  autoCalibrateArmed: !account.autoCalibrateArmed,
                })
              }
              disabled={busyAction !== null}
              title="Toggle continuous AI Auto-Calibration for selected armed bots"
              className={`flex items-center gap-1.5 px-3 py-2 rounded text-xs font-mono font-bold transition ${
                account.autoCalibrateArmed
                  ? "bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/50 shadow-[0_0_16px_rgba(56,189,248,0.2)]"
                  : "bg-[#151C28] text-[#94A3B8] border border-[#1E293B] hover:text-[#38BDF8]"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {account.autoCalibrateArmed
                  ? `AUTO-CAL (${armedAutoCalCount} ARMED • ${nextAutoCalSec}s)`
                  : "AUTO-CAL: OFF"}
              </span>
            </button>

            <button
              onClick={handleToggleMasterAutoTrade}
              disabled={busyAction !== null}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-display font-bold tracking-wide transition ${
                account.masterAutoTrade && !circuitLocked
                  ? "bg-[#00E599] text-[#04120C] shadow-[0_0_20px_rgba(0,229,153,0.35)]"
                  : "bg-[#151C28] text-[#00E599] border border-[#00E599]/50 hover:bg-[#00E599]/15"
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>
                {account.masterAutoTrade && !circuitLocked
                  ? "AUTOTRADE: ARMED"
                  : "ARM AUTOTRADING"}
              </span>
            </button>

            <button
              onClick={handleEmergencyKillSwitch}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 px-3 py-2 rounded text-xs font-display font-bold bg-[#FF444F] text-white hover:bg-[#FF444F]/90 transition shadow"
              title="Emergency Stop: Immediately halt all 60 bots and disarm autotrading"
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">KILL SWITCH</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation Sub-Bar */}
        <div className="max-w-[1680px] mx-auto mt-2.5 pt-2 border-t border-[#1E293B]/80 flex items-center justify-between gap-2 overflow-x-auto">
          <nav className="flex items-center gap-1.5">
            {[
              {
                id: "COMMAND_DECK",
                label: "Command Deck",
                icon: Activity,
              },
              {
                id: "BOT_FLEET_60",
                label: `60-Bot Fleet (${runningBotsCount}/60)`,
                icon: Bot,
              },
              {
                id: "AI_CALIBRATION",
                label: `AI Auto-Calibration (${armedAutoCalCount} Armed)`,
                icon: BrainCircuit,
              },
              {
                id: "BEST_SIGNALS",
                label: `Best Signals (${signals.length})`,
                icon: Radar,
              },
              {
                id: "RISK_STRATEGY",
                label: "Risk Management Strategy",
                icon: ShieldCheck,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as WorkspaceTab)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-display font-semibold shrink-0 transition ${
                    active
                      ? "bg-[#151C28] text-[#00E599] border border-[#00E599]/45"
                      : "text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#151C28]/50 border border-transparent"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Toast Feedback Pill */}
          {toast && (
            <div
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs font-mono shrink-0 border ${
                toast.tone === "emerald"
                  ? "bg-[#00E599]/15 text-[#00E599] border-[#00E599]/40"
                  : toast.tone === "cyan"
                  ? "bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40"
                  : toast.tone === "amber"
                  ? "bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40"
                  : "bg-[#FF444F]/20 text-[#FF444F] border-[#FF444F]/50"
              }`}
            >
              {toast.tone === "crimson" || toast.tone === "amber" ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{toast.text}</span>
            </div>
          )}
        </div>
      </header>

      {/* Main Terminal Canvas */}
      <main className="flex-1 max-w-[1680px] w-full mx-auto p-4 space-y-4">
        {/* Global Circuit Breaker Banner visible across ALL tabs when tripped */}
        {circuitLocked && (
          <div className="p-3.5 rounded-lg bg-[#FF444F]/15 border border-[#FF444F]/50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#FF444F] shrink-0" />
              <div>
                <div className="font-display text-xs sm:text-sm font-bold text-[#F1F5F9]">
                  {risk.sessionLossLockTriggered
                    ? `RISK CIRCUIT BREAKER PAUSED AUTOTRADING (Stop-Loss -$${risk.maxDailyLoss} / Drawdown ${risk.maxDrawdownPct}% Hit)`
                    : `DAILY TAKE-PROFIT TARGET REACHED (+$${risk.dailyTakeProfit}) — AUTOTRADING PAUSED TO LOCK GAINS`}
                </div>
                <div className="text-xs text-[#CBD5E1]">
                  Click &ldquo;Unlock &amp; Resume Autotrading&rdquo; to re-anchor your risk window from ${account.balance.toFixed(2)} and continue trading, or Reset $10k Session.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleUnlockAndResumeAutoTrade}
                disabled={busyAction !== null}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#00E599] text-[#04120C] text-xs font-display font-bold hover:bg-[#00E599]/90 transition"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock &amp; Resume Autotrading</span>
              </button>
              <button
                onClick={handleResetSession}
                disabled={busyAction !== null}
                className="px-3 py-2 rounded bg-[#151C28] border border-[#1E293B] text-xs font-mono text-[#F1F5F9] hover:border-[#38BDF8]/50 transition"
              >
                Reset $10k
              </button>
            </div>
          </div>
        )}

        {activeTab === "COMMAND_DECK" && (
          <>
            {/* 1. Live Deriv Market & Last-Digit Entropy Panel */}
            <MarketTelemetryPanel
              selectedSymbol={account.selectedSymbol}
              onSelectSymbol={handleSelectSymbol}
              ticks={ticks}
              digitTelemetry={digitTelemetry}
              techTelemetry={techTelemetry}
              wsConnected={wsConnected}
              feedSource={account.feedSource}
              latencyMs={latencyMs}
              onToggleFeedSource={handleToggleFeedSource}
              onInjectSpike={injectSpikeTest}
            />

            {/* 2. Quick Split: Active Fleet Quick-Control (8 Top Slots) + Top 4 Prime Signals */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Left 7 Cols: Active / Top AI Bots Quick Deck with Selected Armed Auto-Calibration */}
              <div className="xl:col-span-7 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Bot className="w-4 h-4 text-[#00E599]" />
                    <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                      ARMED &amp; AUTO-CALIBRATING BOTS ({runningBotsCount}/60)
                    </h2>
                    <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-[11px] font-mono text-[#38BDF8]">
                      {account.autoCalibrateArmed
                        ? `${armedAutoCalCount} Auto-Cal • Next ${nextAutoCalSec}s`
                        : "Auto-Cal Paused"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {runningBotsCount < 60 && (
                      <button
                        onClick={() => handleBatchBots("START_ALL_60")}
                        disabled={busyAction !== null}
                        className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-mono font-semibold bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90 transition disabled:opacity-40"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>Arm All 60</span>
                      </button>
                    )}
                    <button
                      onClick={() =>
                        handleCalibrate({
                          scope: "SELECTED_ARMED",
                          ticksAnalyzed: 1500,
                        })
                      }
                      disabled={busyAction !== null || armedAutoCalCount === 0}
                      className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-mono bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40 hover:bg-[#38BDF8]/25 transition disabled:opacity-40"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Calibrate Armed ({armedAutoCalCount})</span>
                    </button>
                    <button
                      onClick={() => setActiveTab("BOT_FLEET_60")}
                      className="px-2.5 py-1 rounded text-xs font-mono bg-[#151C28] text-[#F1F5F9] border border-[#1E293B] hover:border-[#00E599]/50 transition"
                    >
                      Open All 60 Bots →
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {topDeckBots.map((bot) => {
                    const isRunning = bot.status === "RUNNING";
                    const gen = bot.aiParameters?.calibrationGeneration ?? 1;
                    return (
                      <div
                        key={bot.botCode}
                        className={`p-3 rounded border flex items-center justify-between gap-2 ${
                          isRunning
                            ? "bg-[#131B27] border-[#00E599]/40"
                            : "bg-[#0B0F16] border-[#1E293B]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-mono font-bold text-[#38BDF8]">
                              {bot.botCode}
                            </span>
                            <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                              {bot.name}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-0.5">
                            {bot.symbol} • G#{gen} • WR {bot.winRate.toFixed(1)}
                            % •{" "}
                            <span
                              className={
                                bot.netPnl >= 0
                                  ? "text-[#00E599]"
                                  : "text-[#FF444F]"
                              }
                            >
                              {bot.netPnl >= 0 ? "+" : ""}$
                              {bot.netPnl.toFixed(2)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleToggleBotAutoCal(bot)}
                            disabled={busyAction !== null}
                            title="Toggle Auto-Calibration for this bot"
                            className={`px-2 py-1 rounded text-[10px] font-mono font-semibold border transition ${
                              bot.autoCalibrate
                                ? "bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40"
                                : "bg-[#151C28] text-[#64748B] border-[#1E293B]"
                            }`}
                          >
                            {bot.autoCalibrate ? "AUTO" : "MAN"}
                          </button>

                          <button
                            onClick={() => handleManualExecuteBot(bot.botCode)}
                            disabled={busyAction !== null}
                            className="px-2 py-1 rounded text-[11px] font-mono bg-[#151C28] text-[#CBD5E1] border border-[#1E293B] hover:text-[#00E599]"
                          >
                            1x
                          </button>

                          <button
                            onClick={() => handleToggleBot(bot)}
                            disabled={busyAction !== null}
                            className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold ${
                              isRunning
                                ? "bg-[#FF444F]/20 text-[#FF444F]"
                                : "bg-[#00E599]/20 text-[#00E599]"
                            }`}
                          >
                            {isRunning ? "STOP" : "ARM"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right 5 Cols: Prime Actionable Signals Quick Feed */}
              <div className="xl:col-span-5 bg-[#0F141C] border border-[#1E293B] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
                  <div className="flex items-center gap-2">
                    <Radar className="w-4 h-4 text-[#38BDF8]" />
                    <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                      PRIME AI SIGNALS
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleScanSignals}
                      disabled={busyAction !== null}
                      className="px-2.5 py-1 rounded text-xs font-mono bg-[#151C28] text-[#38BDF8] border border-[#38BDF8]/35 hover:bg-[#38BDF8]/15"
                    >
                      Rescan
                    </button>
                    <button
                      onClick={() => setActiveTab("BEST_SIGNALS")}
                      className="px-2.5 py-1 rounded text-xs font-mono bg-[#151C28] text-[#F1F5F9] border border-[#1E293B]"
                    >
                      All Signals →
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {signals.slice(0, 4).map((sig) => (
                    <div
                      key={sig.id}
                      className="p-2.5 rounded bg-[#0B0F16] border border-[#1E293B] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-mono text-xs">
                          <span className="font-bold text-[#F1F5F9]">
                            {sig.symbolLabel}
                          </span>
                          <span className="text-[#00E599] font-bold">
                            {sig.directionLabel}
                          </span>
                          <span className="text-[#38BDF8]">
                            {sig.confidence.toFixed(1)}% AI
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B] truncate mt-0.5">
                          {sig.indicatorsSummary}
                        </div>
                      </div>

                      <button
                        onClick={() => handleOneClickTradeSignal(sig.id, 3.0)}
                        disabled={busyAction !== null}
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold bg-[#00E599] text-[#04120C] hover:bg-[#00E599]/90"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>Trade $3</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. Persistent Live Autotrading & Execution Ledger */}
            <LiveExecutionDock
              executions={executions}
              account={account}
              runningBotsCount={runningBotsCount}
              circuitLocked={circuitLocked}
              cycleCount={cycleCount}
              cadenceMs={cadenceMs}
              onChangeCadenceMs={setCadenceMs}
              onToggleMasterAutoTrade={handleToggleMasterAutoTrade}
              onStepAutotradeOnce={executeAutotradeCycle}
              onResetSession={handleResetSession}
              busyAction={busyAction}
            />
          </>
        )}

        {activeTab === "BOT_FLEET_60" && (
          <>
            <BotFleetMatrix
              bots={bots}
              maxConcurrentBots={risk.maxConcurrentBots}
              autoCalibrateArmed={account.autoCalibrateArmed}
              nextAutoCalSec={nextAutoCalSec}
              busyAction={busyAction}
              selectedBotCodes={selectedBotCodes}
              onChangeSelectedBotCodes={setSelectedBotCodes}
              onToggleBot={handleToggleBot}
              onToggleBotAutoCal={handleToggleBotAutoCal}
              onUpdateBotConfig={handleUpdateBotConfig}
              onBatchAction={handleBatchBots}
              onCalibrateScope={(scope, botCode, category, botCodes) =>
                handleCalibrate({
                  scope,
                  botCode,
                  category,
                  botCodes,
                  ticksAnalyzed: 2000,
                })
              }
              onManualExecuteBot={handleManualExecuteBot}
            />
            <LiveExecutionDock
              executions={executions}
              account={account}
              runningBotsCount={runningBotsCount}
              circuitLocked={circuitLocked}
              cycleCount={cycleCount}
              cadenceMs={cadenceMs}
              onChangeCadenceMs={setCadenceMs}
              onToggleMasterAutoTrade={handleToggleMasterAutoTrade}
              onStepAutotradeOnce={executeAutotradeCycle}
              onResetSession={handleResetSession}
              busyAction={busyAction}
            />
          </>
        )}

        {activeTab === "AI_CALIBRATION" && (
          <AiCalibrationStudio
            selectedSymbol={account.selectedSymbol}
            account={account}
            bots={bots}
            calibrations={calibrations}
            digitTelemetry={digitTelemetry}
            techTelemetry={techTelemetry}
            nextAutoCalSec={nextAutoCalSec}
            busyAction={busyAction}
            onUpdateAutoCalSettings={handleUpdateAutoCalSettings}
            onToggleBotAutoCal={handleToggleBotAutoCal}
            onArmAndCalibrateBot={handleArmAndCalibrateBot}
            onArmAll60Bots={() => handleBatchBots("START_ALL_60")}
            onRunCalibration={handleCalibrate}
          />
        )}

        {activeTab === "BEST_SIGNALS" && (
          <>
            <BestSignalsScanner
              signals={signals}
              busyAction={busyAction}
              onScanSignals={handleScanSignals}
              onOneClickTradeSignal={handleOneClickTradeSignal}
              onRouteSignalToBot={handleRouteSignalToBot}
            />
            <LiveExecutionDock
              executions={executions}
              account={account}
              runningBotsCount={runningBotsCount}
              circuitLocked={circuitLocked}
              cycleCount={cycleCount}
              cadenceMs={cadenceMs}
              onChangeCadenceMs={setCadenceMs}
              onToggleMasterAutoTrade={handleToggleMasterAutoTrade}
              onStepAutotradeOnce={executeAutotradeCycle}
              onResetSession={handleResetSession}
              busyAction={busyAction}
            />
          </>
        )}

        {activeTab === "RISK_STRATEGY" && (
          <RiskManagementPanel
            risk={risk}
            account={account}
            runningBotsCount={runningBotsCount}
            busyAction={busyAction}
            onApplyPreset={handleApplyRiskPreset}
            onSaveCustomRisk={handleSaveCustomRisk}
            onUnlockCircuitBreaker={handleUnlockCircuitBreaker}
          />
        )}
      </main>

      {/* Real Deriv API Order Bridge & AES-256-GCM Vault Modal */}
      <DerivOrderBridgeModal
        open={showApiModal}
        onClose={() => setShowApiModal(false)}
        account={account}
        sessionToken={sessionToken}
        onSessionTokenChanged={(tok, nextAppId) => {
          setSessionToken(tok);
          setAccount((prev) => ({ ...prev, derivAppId: nextAppId }));
        }}
        wsConnected={wsConnected}
        latencyMs={latencyMs}
        onAccountAndRiskUpdated={(nextAcc, nextRisk) => {
          setAccount(nextAcc);
          if (nextRisk) setRisk(nextRisk);
        }}
        onNotify={notify}
      />
    </div>
  );
}
