import {
  pgTable,
  serial,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";

export interface BotAiParameters {
  rsiPeriod: number;
  emaFast: number;
  emaSlow: number;
  digitEntropyMax: number;
  zScoreTrigger: number;
  hurstTarget: number;
  spikeHazardThreshold: number;
  calibrationGeneration: number;
}

export const tradingAccounts = pgTable("trading_accounts", {
  id: serial("id").primaryKey(),
  accountName: text("account_name").notNull().default("NEXUS Quant Master"),
  accountMode: text("account_mode").notNull().default("DEMO"),
  derivAppId: text("deriv_app_id").notNull().default("1089"),
  balance: doublePrecision("balance").notNull().default(10000.0),
  startingBalance: doublePrecision("starting_balance").notNull().default(10000.0),
  sessionPnl: doublePrecision("session_pnl").notNull().default(0.0),
  totalTrades: integer("total_trades").notNull().default(0),
  winningTrades: integer("winning_trades").notNull().default(0),
  masterAutoTrade: boolean("master_auto_trade").notNull().default(false),
  autoRouteSignals: boolean("auto_route_signals").notNull().default(true),
  autoCalibrateArmed: boolean("auto_calibrate_armed").notNull().default(true),
  autoCalibrateIntervalSec: integer("auto_calibrate_interval_sec").notNull().default(25),
  autoCalibrateOnArm: boolean("auto_calibrate_on_arm").notNull().default(true),
  autoCalibrateLossTrigger: integer("auto_calibrate_loss_trigger").notNull().default(2),
  killSwitchActive: boolean("kill_switch_active").notNull().default(false),
  selectedSymbol: text("selected_symbol").notNull().default("R_100"),
  feedSource: text("feed_source").notNull().default("DERIV_WS_HYBRID"),
  executionMode: text("execution_mode").notNull().default("PAPER_SIMULATOR"), // "PAPER_SIMULATOR" | "DERIV_LIVE_WS"
  encryptedApiToken: text("encrypted_api_token"), // AES-256-GCM v1:iv:tag:ciphertext (never sent to client)
  maskedApiToken: text("masked_api_token"),
  derivLoginId: text("deriv_login_id"),
  derivCurrency: text("deriv_currency").notNull().default("USD"),
  derivIsVirtual: boolean("deriv_is_virtual").notNull().default(true),
  vrtcVerified: boolean("vrtc_verified").notNull().default(false),
  vrtcVerifiedLoginId: text("vrtc_verified_login_id"),
  strictVrtcGuard: boolean("strict_vrtc_guard").notNull().default(false),
  derivTokenScopes: jsonb("deriv_token_scopes").$type<string[]>().notNull().default([]),
  lastBridgeSyncAt: timestamp("last_bridge_sync_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const derivBots = pgTable("deriv_bots", {
  id: serial("id").primaryKey(),
  botCode: text("bot_code").notNull().unique(),
  slotNumber: integer("slot_number").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  symbol: text("symbol").notNull(),
  contractType: text("contract_type").notNull(),
  barrierPrediction: integer("barrier_prediction"),
  tickDuration: integer("tick_duration").notNull().default(1),
  baseStake: doublePrecision("base_stake").notNull().default(2.0),
  stakingMethod: text("staking_method").notNull().default("MARTINGALE"),
  martingaleMultiplier: doublePrecision("martingale_multiplier").notNull().default(1.85),
  currentStep: integer("current_step").notNull().default(0),
  status: text("status").notNull().default("IDLE"),
  autoCalibrate: boolean("auto_calibrate").notNull().default(true),
  autoCalibratedCount: integer("auto_calibrated_count").notNull().default(0),
  aiConfidence: doublePrecision("ai_confidence").notNull().default(82.0),
  entryThreshold: doublePrecision("entry_threshold").notNull().default(75.0),
  winRate: doublePrecision("win_rate").notNull().default(68.0),
  profitFactor: doublePrecision("profit_factor").notNull().default(1.65),
  totalTrades: integer("total_trades").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  netPnl: doublePrecision("net_pnl").notNull().default(0.0),
  sharpeScore: doublePrecision("sharpe_score").notNull().default(1.85),
  maxDrawdown: doublePrecision("max_drawdown").notNull().default(3.2),
  volatilityRegime: text("volatility_regime").notNull().default("NORMAL"),
  strategySummary: text("strategy_summary").notNull(),
  sparklineHistory: jsonb("sparkline_history").$type<number[]>().notNull(),
  aiParameters: jsonb("ai_parameters").$type<BotAiParameters>().notNull(),
  lastCalibratedAt: timestamp("last_calibrated_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const riskStrategies = pgTable("risk_strategies", {
  id: serial("id").primaryKey(),
  activeProfileName: text("active_profile_name").notNull().default("UNLIMITED_NO_CAPS"),
  maxDailyLoss: doublePrecision("max_daily_loss").notNull().default(0.0),
  dailyTakeProfit: doublePrecision("daily_take_profit").notNull().default(0.0),
  maxDrawdownPct: doublePrecision("max_drawdown_pct").notNull().default(0.0),
  maxConcurrentBots: integer("max_concurrent_bots").notNull().default(60),
  maxConsecutiveLosses: integer("max_consecutive_losses").notNull().default(0),
  maxStakeCap: doublePrecision("max_stake_cap").notNull().default(0.0),
  globalStakingOverride: text("global_staking_override").notNull().default("BOT_DEFAULT"),
  globalMultiplierCap: doublePrecision("global_multiplier_cap").notNull().default(0.0),
  cooldownSeconds: integer("cooldown_seconds").notNull().default(0),
  autoPauseHighVolatility: boolean("auto_pause_high_volatility").notNull().default(false),
  sessionLossLockTriggered: boolean("session_loss_lock_triggered").notNull().default(false),
  sessionProfitLockTriggered: boolean("session_profit_lock_triggered").notNull().default(false),
  pnlAnchor: doublePrecision("pnl_anchor").notNull().default(0.0),
  consecutiveLossCounter: integer("consecutive_loss_counter").notNull().default(0),
  peakBalance: doublePrecision("peak_balance").notNull().default(10000.0),
  currentDrawdownPct: doublePrecision("current_drawdown_pct").notNull().default(0.0),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const aiCalibrations = pgTable("ai_calibrations", {
  id: serial("id").primaryKey(),
  targetScope: text("target_scope").notNull(),
  triggerType: text("trigger_type").notNull().default("MANUAL"),
  botCode: text("bot_code"),
  category: text("category"),
  symbol: text("symbol").notNull(),
  regimeDetected: text("regime_detected").notNull(),
  ticksAnalyzed: integer("ticks_analyzed").notNull().default(1000),
  botsCalibratedCount: integer("bots_calibrated_count").notNull().default(1),
  beforeWinRate: doublePrecision("before_win_rate").notNull(),
  afterWinRate: doublePrecision("after_win_rate").notNull(),
  beforeSharpe: doublePrecision("before_sharpe").notNull(),
  afterSharpe: doublePrecision("after_sharpe").notNull(),
  optimalBarrier: integer("optimal_barrier"),
  optimalTickDuration: integer("optimal_tick_duration").notNull(),
  optimalMultiplier: doublePrecision("optimal_multiplier").notNull(),
  optimalEntryThreshold: doublePrecision("optimal_entry_threshold").notNull(),
  monteCarloSurvivalPct: doublePrecision("monte_carlo_survival_pct").notNull(),
  lossCurve: jsonb("loss_curve").$type<number[]>().notNull(),
  summaryNotes: text("summary_notes").notNull(),
  applied: boolean("applied").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const tradingSignals = pgTable("trading_signals", {
  id: serial("id").primaryKey(),
  signalCode: text("signal_code").notNull(),
  symbol: text("symbol").notNull(),
  symbolLabel: text("symbol_label").notNull(),
  contractType: text("contract_type").notNull(),
  directionLabel: text("direction_label").notNull(),
  barrier: integer("barrier"),
  tickDuration: integer("tick_duration").notNull().default(1),
  payoutPct: doublePrecision("payout_pct").notNull().default(88.5),
  confidence: doublePrecision("confidence").notNull(),
  expectedEdgePct: doublePrecision("expected_edge_pct").notNull(),
  regime: text("regime").notNull(),
  supportingBotCode: text("supporting_bot_code").notNull(),
  indicatorsSummary: text("indicators_summary").notNull(),
  status: text("status").notNull().default("ACTIVE"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const tradeExecutions = pgTable("trade_executions", {
  id: serial("id").primaryKey(),
  tradeRef: text("trade_ref").notNull(),
  botCode: text("bot_code").notNull(),
  botName: text("bot_name").notNull(),
  symbol: text("symbol").notNull(),
  contractType: text("contract_type").notNull(),
  directionLabel: text("direction_label").notNull(),
  barrier: text("barrier"),
  tickDuration: integer("tick_duration").notNull(),
  stake: doublePrecision("stake").notNull(),
  payoutPct: doublePrecision("payout_pct").notNull(),
  entrySpot: doublePrecision("entry_spot").notNull(),
  exitSpot: doublePrecision("exit_spot").notNull(),
  exitDigit: integer("exit_digit").notNull(),
  won: boolean("won").notNull(),
  pnl: doublePrecision("pnl").notNull(),
  executionSource: text("execution_source").notNull().default("AUTOTRADE"),
  executionChannel: text("execution_channel").notNull().default("SIMULATOR"), // "SIMULATOR" | "DERIV_WS_LIVE"
  derivContractId: text("deriv_contract_id"),
  derivProposalId: text("deriv_proposal_id"),
  derivTxId: text("deriv_tx_id"),
  stakingStep: integer("staking_step").notNull().default(0),
  executedAt: timestamp("executed_at").defaultNow().notNull(),
});

export type TradingAccountServerRow = typeof tradingAccounts.$inferSelect;
export type TradingAccountRow = Omit<TradingAccountServerRow, "encryptedApiToken"> & {
  hasEncryptedToken: boolean;
};

export function sanitizeAccountForClient(
  row: TradingAccountServerRow
): TradingAccountRow {
  const { encryptedApiToken, ...safe } = row;
  return {
    ...safe,
    hasEncryptedToken: Boolean(encryptedApiToken),
  };
}

export type DerivBotRow = typeof derivBots.$inferSelect;
export type RiskStrategyRow = typeof riskStrategies.$inferSelect;
export type AiCalibrationRow = typeof aiCalibrations.$inferSelect;
export type TradingSignalRow = typeof tradingSignals.$inferSelect;
export type TradeExecutionRow = typeof tradeExecutions.$inferSelect;
