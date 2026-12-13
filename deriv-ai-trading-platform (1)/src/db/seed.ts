import { db } from "./index";
import {
  tradingAccounts,
  derivBots,
  riskStrategies,
  aiCalibrations,
  tradingSignals,
  tradeExecutions,
  type BotAiParameters,
} from "./schema";
import { count, sql } from "drizzle-orm";
import { generateRankedSignals } from "@/lib/quant-engine";

let schemaVerified = false;

async function ensureTablesExist(): Promise<void> {
  if (schemaVerified) return;

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS trading_accounts (
      id SERIAL PRIMARY KEY,
      account_name TEXT NOT NULL DEFAULT 'NEXUS Quant Master',
      account_mode TEXT NOT NULL DEFAULT 'DEMO',
      deriv_app_id TEXT NOT NULL DEFAULT '1089',
      balance DOUBLE PRECISION NOT NULL DEFAULT 10000.0,
      starting_balance DOUBLE PRECISION NOT NULL DEFAULT 10000.0,
      session_pnl DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      total_trades INTEGER NOT NULL DEFAULT 0,
      winning_trades INTEGER NOT NULL DEFAULT 0,
      master_auto_trade BOOLEAN NOT NULL DEFAULT false,
      auto_route_signals BOOLEAN NOT NULL DEFAULT true,
      auto_calibrate_armed BOOLEAN NOT NULL DEFAULT true,
      auto_calibrate_interval_sec INTEGER NOT NULL DEFAULT 25,
      auto_calibrate_on_arm BOOLEAN NOT NULL DEFAULT true,
      auto_calibrate_loss_trigger INTEGER NOT NULL DEFAULT 2,
      kill_switch_active BOOLEAN NOT NULL DEFAULT false,
      selected_symbol TEXT NOT NULL DEFAULT 'R_100',
      feed_source TEXT NOT NULL DEFAULT 'DERIV_WS_HYBRID',
      execution_mode TEXT NOT NULL DEFAULT 'PAPER_SIMULATOR',
      encrypted_api_token TEXT,
      masked_api_token TEXT,
      deriv_login_id TEXT,
      deriv_currency TEXT NOT NULL DEFAULT 'USD',
      deriv_is_virtual BOOLEAN NOT NULL DEFAULT true,
      vrtc_verified BOOLEAN NOT NULL DEFAULT false,
      vrtc_verified_login_id TEXT,
      strict_vrtc_guard BOOLEAN NOT NULL DEFAULT false,
      deriv_token_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
      last_bridge_sync_at TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS deriv_bots (
      id SERIAL PRIMARY KEY,
      bot_code TEXT NOT NULL UNIQUE,
      slot_number INTEGER NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      symbol TEXT NOT NULL,
      contract_type TEXT NOT NULL,
      barrier_prediction INTEGER,
      tick_duration INTEGER NOT NULL DEFAULT 1,
      base_stake DOUBLE PRECISION NOT NULL DEFAULT 2.0,
      staking_method TEXT NOT NULL DEFAULT 'MARTINGALE',
      martingale_multiplier DOUBLE PRECISION NOT NULL DEFAULT 1.85,
      current_step INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'IDLE',
      auto_calibrate BOOLEAN NOT NULL DEFAULT true,
      auto_calibrated_count INTEGER NOT NULL DEFAULT 0,
      ai_confidence DOUBLE PRECISION NOT NULL DEFAULT 82.0,
      entry_threshold DOUBLE PRECISION NOT NULL DEFAULT 75.0,
      win_rate DOUBLE PRECISION NOT NULL DEFAULT 68.0,
      profit_factor DOUBLE PRECISION NOT NULL DEFAULT 1.65,
      total_trades INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      net_pnl DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      sharpe_score DOUBLE PRECISION NOT NULL DEFAULT 1.85,
      max_drawdown DOUBLE PRECISION NOT NULL DEFAULT 3.2,
      volatility_regime TEXT NOT NULL DEFAULT 'NORMAL',
      strategy_summary TEXT NOT NULL,
      sparkline_history JSONB NOT NULL,
      ai_parameters JSONB NOT NULL,
      last_calibrated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS risk_strategies (
      id SERIAL PRIMARY KEY,
      active_profile_name TEXT NOT NULL DEFAULT 'UNLIMITED_NO_CAPS',
      max_daily_loss DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      daily_take_profit DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      max_drawdown_pct DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      max_concurrent_bots INTEGER NOT NULL DEFAULT 60,
      max_consecutive_losses INTEGER NOT NULL DEFAULT 0,
      max_stake_cap DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      global_staking_override TEXT NOT NULL DEFAULT 'BOT_DEFAULT',
      global_multiplier_cap DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      cooldown_seconds INTEGER NOT NULL DEFAULT 0,
      auto_pause_high_volatility BOOLEAN NOT NULL DEFAULT false,
      session_loss_lock_triggered BOOLEAN NOT NULL DEFAULT false,
      session_profit_lock_triggered BOOLEAN NOT NULL DEFAULT false,
      pnl_anchor DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      consecutive_loss_counter INTEGER NOT NULL DEFAULT 0,
      peak_balance DOUBLE PRECISION NOT NULL DEFAULT 10000.0,
      current_drawdown_pct DOUBLE PRECISION NOT NULL DEFAULT 0.0,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ai_calibrations (
      id SERIAL PRIMARY KEY,
      target_scope TEXT NOT NULL,
      trigger_type TEXT NOT NULL DEFAULT 'MANUAL',
      bot_code TEXT,
      category TEXT,
      symbol TEXT NOT NULL,
      regime_detected TEXT NOT NULL,
      ticks_analyzed INTEGER NOT NULL DEFAULT 1000,
      bots_calibrated_count INTEGER NOT NULL DEFAULT 1,
      before_win_rate DOUBLE PRECISION NOT NULL,
      after_win_rate DOUBLE PRECISION NOT NULL,
      before_sharpe DOUBLE PRECISION NOT NULL,
      after_sharpe DOUBLE PRECISION NOT NULL,
      optimal_barrier INTEGER,
      optimal_tick_duration INTEGER NOT NULL,
      optimal_multiplier DOUBLE PRECISION NOT NULL,
      optimal_entry_threshold DOUBLE PRECISION NOT NULL,
      monte_carlo_survival_pct DOUBLE PRECISION NOT NULL,
      loss_curve JSONB NOT NULL,
      summary_notes TEXT NOT NULL,
      applied BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS trading_signals (
      id SERIAL PRIMARY KEY,
      signal_code TEXT NOT NULL,
      symbol TEXT NOT NULL,
      symbol_label TEXT NOT NULL,
      contract_type TEXT NOT NULL,
      direction_label TEXT NOT NULL,
      barrier INTEGER,
      tick_duration INTEGER NOT NULL DEFAULT 1,
      payout_pct DOUBLE PRECISION NOT NULL DEFAULT 88.5,
      confidence DOUBLE PRECISION NOT NULL,
      expected_edge_pct DOUBLE PRECISION NOT NULL,
      regime TEXT NOT NULL,
      supporting_bot_code TEXT NOT NULL,
      indicators_summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS trade_executions (
      id SERIAL PRIMARY KEY,
      trade_ref TEXT NOT NULL,
      bot_code TEXT NOT NULL,
      bot_name TEXT NOT NULL,
      symbol TEXT NOT NULL,
      contract_type TEXT NOT NULL,
      direction_label TEXT NOT NULL,
      barrier TEXT,
      tick_duration INTEGER NOT NULL,
      stake DOUBLE PRECISION NOT NULL,
      payout_pct DOUBLE PRECISION NOT NULL,
      entry_spot DOUBLE PRECISION NOT NULL,
      exit_spot DOUBLE PRECISION NOT NULL,
      exit_digit INTEGER NOT NULL,
      won BOOLEAN NOT NULL,
      pnl DOUBLE PRECISION NOT NULL,
      execution_source TEXT NOT NULL DEFAULT 'AUTOTRADE',
      execution_channel TEXT NOT NULL DEFAULT 'SIMULATOR',
      deriv_contract_id TEXT,
      deriv_proposal_id TEXT,
      deriv_tx_id TEXT,
      staking_step INTEGER NOT NULL DEFAULT 0,
      executed_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'PAPER_SIMULATOR';
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS encrypted_api_token TEXT;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS masked_api_token TEXT;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS deriv_login_id TEXT;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS deriv_currency TEXT NOT NULL DEFAULT 'USD';
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS deriv_is_virtual BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS vrtc_verified BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS vrtc_verified_login_id TEXT;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS strict_vrtc_guard BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS deriv_token_scopes JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS last_bridge_sync_at TIMESTAMP;

    ALTER TABLE trade_executions ADD COLUMN IF NOT EXISTS execution_channel TEXT NOT NULL DEFAULT 'SIMULATOR';
    ALTER TABLE trade_executions ADD COLUMN IF NOT EXISTS deriv_contract_id TEXT;
    ALTER TABLE trade_executions ADD COLUMN IF NOT EXISTS deriv_proposal_id TEXT;
    ALTER TABLE trade_executions ADD COLUMN IF NOT EXISTS deriv_tx_id TEXT;
  `);

  schemaVerified = true;
}

interface BotBlueprint {
  slot: number;
  name: string;
  category: string;
  symbol: string;
  contractType: string;
  barrier: number | null;
  tickDuration: number;
  baseStake: number;
  stakingMethod: string;
  multiplier: number;
  winRate: number;
  aiConfidence: number;
  sharpe: number;
  initialStatus: "RUNNING" | "IDLE" | "PAUSED";
  summary: string;
}

function buildSixtyBotBlueprints(): BotBlueprint[] {
  const blueprints: BotBlueprint[] = [
    // 01-10: DIGIT OVER / UNDER
    { slot: 1, name: "V100 Over-2 Entropy Sniper", category: "DIGIT_OVER_UNDER", symbol: "R_100", contractType: "DIGITOVER", barrier: 2, tickDuration: 1, baseStake: 2.0, stakingMethod: "MARTINGALE", multiplier: 2.15, winRate: 74.2, aiConfidence: 91.4, sharpe: 2.38, initialStatus: "RUNNING", summary: "Triggers Over 2 when digits 0-2 compress below 22% over 100 ticks." },
    { slot: 2, name: "V75 Over-3 Skew Harvester", category: "DIGIT_OVER_UNDER", symbol: "R_75", contractType: "DIGITOVER", barrier: 3, tickDuration: 1, baseStake: 2.5, stakingMethod: "MARTINGALE", multiplier: 1.95, winRate: 64.8, aiConfidence: 88.6, sharpe: 2.14, initialStatus: "RUNNING", summary: "Captures upper-tail last-digit expansion on Volatility 75." },
    { slot: 3, name: "1HZ100V Under-7 Mean Lock", category: "DIGIT_OVER_UNDER", symbol: "1HZ100V", contractType: "DIGITUNDER", barrier: 7, tickDuration: 1, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.65, winRate: 73.6, aiConfidence: 89.2, sharpe: 2.26, initialStatus: "IDLE", summary: "1-second tick Under-7 entry following consecutive 8-9 digit clusters." },
    { slot: 4, name: "V50 Under-6 Chi-Square Matrix", category: "DIGIT_OVER_UNDER", symbol: "R_50", contractType: "DIGITUNDER", barrier: 6, tickDuration: 1, baseStake: 1.5, stakingMethod: "MARTINGALE", multiplier: 1.92, winRate: 63.9, aiConfidence: 84.5, sharpe: 1.92, initialStatus: "IDLE", summary: "Monitors 4-decimal pip distribution chi-square anomalies for Under 6." },
    { slot: 5, name: "1HZ75V Over-1 Safe Compounder", category: "DIGIT_OVER_UNDER", symbol: "1HZ75V", contractType: "DIGITOVER", barrier: 1, tickDuration: 1, baseStake: 3.0, stakingMethod: "COMPOUND_WIN", multiplier: 2.2, winRate: 82.4, aiConfidence: 90.1, sharpe: 2.31, initialStatus: "IDLE", summary: "High-probability Over-1 compounding engine with zero-one avoidance filter." },
    { slot: 6, name: "V25 Over-4 Equilibrium Breaker", category: "DIGIT_OVER_UNDER", symbol: "R_25", contractType: "DIGITOVER", barrier: 4, tickDuration: 2, baseStake: 2.0, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.88, winRate: 54.6, aiConfidence: 83.2, sharpe: 1.84, initialStatus: "IDLE", summary: "95.4% payout Over-4 sniper when upper digits show Markov persistence." },
    { slot: 7, name: "1HZ50V Under-5 Balance Engine", category: "DIGIT_OVER_UNDER", symbol: "1HZ50V", contractType: "DIGITUNDER", barrier: 5, tickDuration: 1, baseStake: 2.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.75, winRate: 55.1, aiConfidence: 82.7, sharpe: 1.81, initialStatus: "IDLE", summary: "Symmetric Under-5 grind strategy on 1s Volatility 50 stream." },
    { slot: 8, name: "V10 Under-8 Ultra-High Hit", category: "DIGIT_OVER_UNDER", symbol: "R_10", contractType: "DIGITUNDER", barrier: 8, tickDuration: 1, baseStake: 4.0, stakingMethod: "FLAT", multiplier: 1.5, winRate: 83.1, aiConfidence: 87.9, sharpe: 2.09, initialStatus: "IDLE", summary: "Low-variance Under-8 harvester filtering digit-8/9 bursts." },
    { slot: 9, name: "JD75 Over-5 Asymmetric Payout", category: "DIGIT_OVER_UNDER", symbol: "JD75", contractType: "DIGITOVER", barrier: 5, tickDuration: 1, baseStake: 1.5, stakingMethod: "DALEMBERT", multiplier: 1.65, winRate: 44.2, aiConfidence: 81.4, sharpe: 1.76, initialStatus: "IDLE", summary: "143% payout asymmetric digit hunter on Jump 75 post-jump calm." },
    { slot: 10, name: "1HZ25V Under-4 Tail Reversion", category: "DIGIT_OVER_UNDER", symbol: "1HZ25V", contractType: "DIGITUNDER", barrier: 4, tickDuration: 2, baseStake: 1.5, stakingMethod: "DALEMBERT", multiplier: 1.6, winRate: 43.8, aiConfidence: 80.6, sharpe: 1.72, initialStatus: "IDLE", summary: "Captures 143% payout Under-4 reversions after upper-digit exhaustion." },

    // 11-20: DIGIT MATCH / DIFFERS
    { slot: 11, name: "1HZ100V Cold-Digit Differs Alpha", category: "DIGIT_MATCH_DIFFERS", symbol: "1HZ100V", contractType: "DIGITDIFF", barrier: 7, tickDuration: 1, baseStake: 5.0, stakingMethod: "DALEMBERT", multiplier: 2.2, winRate: 91.8, aiConfidence: 94.2, sharpe: 2.64, initialStatus: "RUNNING", summary: "Dynamically targets coldest last-digit (<5% freq) on 1HZ100V." },
    { slot: 12, name: "V100 Zero-Repeat Differs Guard", category: "DIGIT_MATCH_DIFFERS", symbol: "R_100", contractType: "DIGITDIFF", barrier: 3, tickDuration: 1, baseStake: 4.0, stakingMethod: "FLAT", multiplier: 2.1, winRate: 91.2, aiConfidence: 92.5, sharpe: 2.45, initialStatus: "IDLE", summary: "Fires Digit Differs immediately after double-repeat digit anomaly." },
    { slot: 13, name: "V75 Entropy Differs Sentinel", category: "DIGIT_MATCH_DIFFERS", symbol: "R_75", contractType: "DIGITDIFF", barrier: 8, tickDuration: 1, baseStake: 4.5, stakingMethod: "DALEMBERT", multiplier: 2.15, winRate: 90.9, aiConfidence: 90.8, sharpe: 2.34, initialStatus: "IDLE", summary: "Tracks 150-tick rolling histogram minimum to isolate dead digits." },
    { slot: 14, name: "1HZ75V Hot-Cluster Match 805x", category: "DIGIT_MATCH_DIFFERS", symbol: "1HZ75V", contractType: "DIGITMATCH", barrier: 4, tickDuration: 1, baseStake: 1.0, stakingMethod: "FLAT", multiplier: 1.15, winRate: 14.2, aiConfidence: 85.4, sharpe: 1.98, initialStatus: "IDLE", summary: "805% payout precision sniper targeting >16% hot-digit clusters." },
    { slot: 15, name: "V50 Cold-9 Differs Precision", category: "DIGIT_MATCH_DIFFERS", symbol: "R_50", contractType: "DIGITDIFF", barrier: 9, tickDuration: 1, baseStake: 3.5, stakingMethod: "COMPOUND_WIN", multiplier: 2.0, winRate: 91.4, aiConfidence: 89.7, sharpe: 2.28, initialStatus: "IDLE", summary: "Compounds 3-win Differs streaks on Volatility 50 cold-tail digits." },
    { slot: 16, name: "1HZ50V Differs Markov Filter", category: "DIGIT_MATCH_DIFFERS", symbol: "1HZ50V", contractType: "DIGITDIFF", barrier: 2, tickDuration: 1, baseStake: 4.0, stakingMethod: "FLAT", multiplier: 2.0, winRate: 90.7, aiConfidence: 88.1, sharpe: 2.12, initialStatus: "IDLE", summary: "Uses 10x10 transition matrix to avoid post-digit transition spikes." },
    { slot: 17, name: "JD100 Match Jackpot Seeker", category: "DIGIT_MATCH_DIFFERS", symbol: "JD100", contractType: "DIGITMATCH", barrier: 6, tickDuration: 1, baseStake: 1.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.2, winRate: 13.8, aiConfidence: 82.9, sharpe: 1.87, initialStatus: "IDLE", summary: "Low-stake 805% payout Digit Match hunter during low-entropy regimes." },
    { slot: 18, name: "V25 Differs Anti-Streak Core", category: "DIGIT_MATCH_DIFFERS", symbol: "R_25", contractType: "DIGITDIFF", barrier: 5, tickDuration: 1, baseStake: 3.0, stakingMethod: "FLAT", multiplier: 2.0, winRate: 90.5, aiConfidence: 87.3, sharpe: 2.06, initialStatus: "IDLE", summary: "Steady non-martingale Differs accumulator on V25." },
    { slot: 19, name: "1HZ10V Differs Micro-Vault", category: "DIGIT_MATCH_DIFFERS", symbol: "1HZ10V", contractType: "DIGITDIFF", barrier: 1, tickDuration: 1, baseStake: 5.0, stakingMethod: "FLAT", multiplier: 1.8, winRate: 91.6, aiConfidence: 91.0, sharpe: 2.39, initialStatus: "IDLE", summary: "Ultra-calm 1s Volatility 10 cold-digit statistical harvester." },
    { slot: 20, name: "JD50 Match Resonance Probe", category: "DIGIT_MATCH_DIFFERS", symbol: "JD50", contractType: "DIGITMATCH", barrier: 0, tickDuration: 1, baseStake: 1.0, stakingMethod: "FLAT", multiplier: 1.15, winRate: 14.5, aiConfidence: 84.0, sharpe: 1.94, initialStatus: "IDLE", summary: "Targets zero-digit clustering around round integer price levels." },

    // 21-30: EVEN / ODD PARITY
    { slot: 21, name: "V100 Markov Even Reversion", category: "EVEN_ODD", symbol: "R_100", contractType: "DIGITEVEN", barrier: null, tickDuration: 1, baseStake: 2.0, stakingMethod: "MARTINGALE", multiplier: 1.98, winRate: 56.4, aiConfidence: 87.8, sharpe: 2.08, initialStatus: "RUNNING", summary: "Enters Even parity after 4+ consecutive Odd ticks with chi-square confirmation." },
    { slot: 22, name: "1HZ100V Odd Streak Exhaustion", category: "EVEN_ODD", symbol: "1HZ100V", contractType: "DIGITODD", barrier: null, tickDuration: 1, baseStake: 2.0, stakingMethod: "MARTINGALE", multiplier: 1.96, winRate: 55.9, aiConfidence: 86.9, sharpe: 2.02, initialStatus: "IDLE", summary: "1s high-speed Odd parity sniper fading extreme Even imbalances (>60%)." },
    { slot: 23, name: "V75 Parity Equilibrium Engine", category: "EVEN_ODD", symbol: "R_75", contractType: "DIGITEVEN", barrier: null, tickDuration: 2, baseStake: 2.5, stakingMethod: "DALEMBERT", multiplier: 1.75, winRate: 55.2, aiConfidence: 85.1, sharpe: 1.95, initialStatus: "IDLE", summary: "D'Alembert smooth recovery parity balancer on Volatility 75." },
    { slot: 24, name: "1HZ75V Odd Momentum Mirror", category: "EVEN_ODD", symbol: "1HZ75V", contractType: "DIGITODD", barrier: null, tickDuration: 1, baseStake: 2.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.8, winRate: 54.8, aiConfidence: 84.3, sharpe: 1.89, initialStatus: "IDLE", summary: "Follows short-window parity momentum bursts using Oscar's Grind." },
    { slot: 25, name: "V50 Alternating Pattern Sniper", category: "EVEN_ODD", symbol: "R_50", contractType: "DIGITEVEN", barrier: null, tickDuration: 1, baseStake: 1.5, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.9, winRate: 55.6, aiConfidence: 85.7, sharpe: 1.97, initialStatus: "IDLE", summary: "Detects E-O-E-O alternating zig-zag regimes on 4-decimal V50." },
    { slot: 26, name: "1HZ50V Odd Z-Score Trigger", category: "EVEN_ODD", symbol: "1HZ50V", contractType: "DIGITODD", barrier: null, tickDuration: 1, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.7, winRate: 54.4, aiConfidence: 83.4, sharpe: 1.83, initialStatus: "IDLE", summary: "Triggers Odd contract when rolling 50-tick Odd ratio drops under 38%." },
    { slot: 27, name: "V25 Even Harmonic Scalper", category: "EVEN_ODD", symbol: "R_25", contractType: "DIGITEVEN", barrier: null, tickDuration: 2, baseStake: 2.0, stakingMethod: "COMPOUND_WIN", multiplier: 1.85, winRate: 55.0, aiConfidence: 84.0, sharpe: 1.88, initialStatus: "IDLE", summary: "2-step positive progression Even parity scalper." },
    { slot: 28, name: "1HZ25V Odd Entropy Balancer", category: "EVEN_ODD", symbol: "1HZ25V", contractType: "DIGITODD", barrier: null, tickDuration: 1, baseStake: 1.5, stakingMethod: "MARTINGALE", multiplier: 1.95, winRate: 54.9, aiConfidence: 83.8, sharpe: 1.86, initialStatus: "IDLE", summary: "Combines Shannon digit entropy and parity run-length filter." },
    { slot: 29, name: "JD25 Even Post-Jump Stabilizer", category: "EVEN_ODD", symbol: "JD25", contractType: "DIGITEVEN", barrier: null, tickDuration: 1, baseStake: 2.0, stakingMethod: "FLAT", multiplier: 1.6, winRate: 54.1, aiConfidence: 81.9, sharpe: 1.77, initialStatus: "IDLE", summary: "Trades parity normalization immediately following Jump 25 discontinuities." },
    { slot: 30, name: "V10 Odd Steady Grinder", category: "EVEN_ODD", symbol: "R_10", contractType: "DIGITODD", barrier: null, tickDuration: 1, baseStake: 2.5, stakingMethod: "OSCARS_GRIND", multiplier: 1.7, winRate: 55.3, aiConfidence: 84.9, sharpe: 1.93, initialStatus: "IDLE", summary: "Conservative parity grinder calibrated for low-volatility R_10." },

    // 31-40: RISE / FALL DIRECTIONAL
    { slot: 31, name: "V75 EMA-9/21 Impulse Call", category: "RISE_FALL", symbol: "R_75", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 3.0, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.95, winRate: 61.4, aiConfidence: 90.6, sharpe: 2.35, initialStatus: "RUNNING", summary: "Rides Hurst > 0.56 bullish micro-trends confirmed by EMA slope > 8bps." },
    { slot: 32, name: "V100 Bollinger Upper Fade Put", category: "RISE_FALL", symbol: "R_100", contractType: "PUT", barrier: null, tickDuration: 4, baseStake: 2.5, stakingMethod: "MARTINGALE", multiplier: 1.94, winRate: 59.8, aiConfidence: 88.9, sharpe: 2.21, initialStatus: "IDLE", summary: "Fades +2.2σ Bollinger Z-score spikes when RSI-14 > 74." },
    { slot: 33, name: "1HZ100V RSI Oversold Snap Call", category: "RISE_FALL", symbol: "1HZ100V", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.8, winRate: 58.9, aiConfidence: 87.5, sharpe: 2.11, initialStatus: "IDLE", summary: "Mean-reversion 5-tick Rise sniper when RSI-14 dips below 26." },
    { slot: 34, name: "1HZ75V Momentum Breakdown Put", category: "RISE_FALL", symbol: "1HZ75V", contractType: "PUT", barrier: null, tickDuration: 5, baseStake: 2.5, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.9, winRate: 58.4, aiConfidence: 86.4, sharpe: 2.04, initialStatus: "IDLE", summary: "Captures bearish 1s micro-breakdowns on negative EMA divergence." },
    { slot: 35, name: "V50 Hurst Mean-Revert Call", category: "RISE_FALL", symbol: "R_50", contractType: "CALL", barrier: null, tickDuration: 4, baseStake: 2.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.8, winRate: 57.6, aiConfidence: 85.2, sharpe: 1.96, initialStatus: "IDLE", summary: "Activates exclusively in Hurst < 0.44 anti-persistent regimes." },
    { slot: 36, name: "V25 VWAP Micro-Pullback Rise", category: "RISE_FALL", symbol: "R_25", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 2.0, stakingMethod: "COMPOUND_WIN", multiplier: 1.85, winRate: 57.9, aiConfidence: 85.8, sharpe: 1.99, initialStatus: "IDLE", summary: "Buys shallow 3-tick pullbacks inside established V25 uptrends." },
    { slot: 37, name: "JD50 Post-Jump Rebound Put", category: "RISE_FALL", symbol: "JD50", contractType: "PUT", barrier: null, tickDuration: 4, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.75, winRate: 57.2, aiConfidence: 84.6, sharpe: 1.91, initialStatus: "IDLE", summary: "Fades overextended upward Jump 50 price dislocations." },
    { slot: 38, name: "1HZ50V Linear Regression Call", category: "RISE_FALL", symbol: "1HZ50V", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 2.0, stakingMethod: "FLAT", multiplier: 1.6, winRate: 56.8, aiConfidence: 83.9, sharpe: 1.85, initialStatus: "IDLE", summary: "30-tick OLS regression channel lower-rail bounce engine." },
    { slot: 39, name: "V10 Tick Velocity Fall Sniper", category: "RISE_FALL", symbol: "R_10", contractType: "PUT", barrier: null, tickDuration: 3, baseStake: 3.0, stakingMethod: "MARTINGALE", multiplier: 1.92, winRate: 58.1, aiConfidence: 86.0, sharpe: 2.01, initialStatus: "IDLE", summary: "Measures tick-by-tick deceleration at local resistance micro-pivots." },
    { slot: 40, name: "JD100 Trend Continuation Call", category: "RISE_FALL", symbol: "JD100", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 1.5, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.88, winRate: 57.4, aiConfidence: 84.8, sharpe: 1.92, initialStatus: "IDLE", summary: "Follows high-momentum Jump 100 directional expansions." },

    // 41-50: BOOM & CRASH SPIKE
    { slot: 41, name: "Boom 1000 Poisson Spike Harvester", category: "BOOM_CRASH_SPIKE", symbol: "BOOM1000", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 2.5, stakingMethod: "DALEMBERT", multiplier: 1.75, winRate: 62.5, aiConfidence: 92.8, sharpe: 2.52, initialStatus: "RUNNING", summary: "Enters 5-tick Boom Call pods when Poisson spike hazard exceeds 68%." },
    { slot: 42, name: "Boom 500 Double-Spike Catcher", category: "BOOM_CRASH_SPIKE", symbol: "BOOM500", contractType: "CALL", barrier: null, tickDuration: 5, baseStake: 2.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.7, winRate: 61.2, aiConfidence: 90.4, sharpe: 2.33, initialStatus: "IDLE", summary: "Targets secondary follow-through spikes within 18 ticks of primary Boom." },
    { slot: 43, name: "Boom 1000 Post-Spike Drift Put", category: "BOOM_CRASH_SPIKE", symbol: "BOOM1000", contractType: "PUT", barrier: null, tickDuration: 3, baseStake: 3.5, stakingMethod: "FLAT", multiplier: 1.5, winRate: 78.4, aiConfidence: 89.5, sharpe: 2.27, initialStatus: "IDLE", summary: "Scalps deterministic downward tick drift immediately after large upward spike." },
    { slot: 44, name: "Boom 500 Micro-Drift Scalper", category: "BOOM_CRASH_SPIKE", symbol: "BOOM500", contractType: "PUT", barrier: null, tickDuration: 2, baseStake: 3.0, stakingMethod: "FLAT", multiplier: 1.5, winRate: 76.1, aiConfidence: 87.2, sharpe: 2.1, initialStatus: "IDLE", summary: "2-tick post-spike decay harvester with automatic dry-spell lock." },
    { slot: 45, name: "Crash 500 Hazard Drop Sniper", category: "BOOM_CRASH_SPIKE", symbol: "CRASH500", contractType: "PUT", barrier: null, tickDuration: 5, baseStake: 2.5, stakingMethod: "DALEMBERT", multiplier: 1.75, winRate: 61.9, aiConfidence: 91.1, sharpe: 2.41, initialStatus: "IDLE", summary: "Captures violent Crash 500 downward drops after extended upward tick runs." },
    { slot: 46, name: "Crash 1000 Exhaustion Drop Engine", category: "BOOM_CRASH_SPIKE", symbol: "CRASH1000", contractType: "PUT", barrier: null, tickDuration: 5, baseStake: 2.0, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.8, winRate: 60.8, aiConfidence: 89.9, sharpe: 2.29, initialStatus: "IDLE", summary: "Combines RSI > 82 exhaustion with Crash 1000 hazard curve." },
    { slot: 47, name: "Crash 1000 Post-Drop Drift Call", category: "BOOM_CRASH_SPIKE", symbol: "CRASH1000", contractType: "CALL", barrier: null, tickDuration: 3, baseStake: 3.5, stakingMethod: "FLAT", multiplier: 1.5, winRate: 78.9, aiConfidence: 89.8, sharpe: 2.3, initialStatus: "IDLE", summary: "Harvests steady upward recovery ticks right after a Crash 1000 drop." },
    { slot: 48, name: "Crash 500 Bounce Tick Collector", category: "BOOM_CRASH_SPIKE", symbol: "CRASH500", contractType: "CALL", barrier: null, tickDuration: 2, baseStake: 3.0, stakingMethod: "COMPOUND_WIN", multiplier: 1.6, winRate: 75.8, aiConfidence: 86.7, sharpe: 2.05, initialStatus: "IDLE", summary: "Compounds 2-tick upward drift windows when spike hazard < 18%." },
    { slot: 49, name: "Boom 500 Support Zone Spike", category: "BOOM_CRASH_SPIKE", symbol: "BOOM500", contractType: "CALL", barrier: null, tickDuration: 6, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.7, winRate: 59.4, aiConfidence: 86.1, sharpe: 2.01, initialStatus: "IDLE", summary: "Aligns rolling 200-tick structural support floors with spike hazard." },
    { slot: 50, name: "Crash 1000 Resistance Drop", category: "BOOM_CRASH_SPIKE", symbol: "CRASH1000", contractType: "PUT", barrier: null, tickDuration: 6, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.7, winRate: 59.7, aiConfidence: 86.5, sharpe: 2.03, initialStatus: "IDLE", summary: "Triggers Put pods when Crash 1000 tests upper Bollinger +2.5σ ceiling." },

    // 51-60: ACCUMULATOR & TURBO
    { slot: 51, name: "V10 Quiet-Regime Accumulator +3%", category: "ACCUMULATOR_TURBO", symbol: "R_10", contractType: "ACCU", barrier: 3, tickDuration: 6, baseStake: 4.0, stakingMethod: "COMPOUND_WIN", multiplier: 1.5, winRate: 72.4, aiConfidence: 90.2, sharpe: 2.32, initialStatus: "IDLE", summary: "Compounds 3% per tick inside low-Z-score Volatility 10 range corridors." },
    { slot: 52, name: "1HZ10V Range Tunnel Accumulator", category: "ACCUMULATOR_TURBO", symbol: "1HZ10V", contractType: "ACCU", barrier: 3, tickDuration: 8, baseStake: 3.5, stakingMethod: "FLAT", multiplier: 1.4, winRate: 71.1, aiConfidence: 89.0, sharpe: 2.22, initialStatus: "IDLE", summary: "Auto-takes profit at 8 ticks before range barrier expansion." },
    { slot: 53, name: "V25 Volatility Squeeze Accu +4%", category: "ACCUMULATOR_TURBO", symbol: "R_25", contractType: "ACCU", barrier: 4, tickDuration: 5, baseStake: 3.0, stakingMethod: "DALEMBERT", multiplier: 1.65, winRate: 68.5, aiConfidence: 87.4, sharpe: 2.11, initialStatus: "IDLE", summary: "Detects Bollinger bandwidth compression to run 5-tick Accumulators." },
    { slot: 54, name: "1HZ25V Micro-Corridor Compounder", category: "ACCUMULATOR_TURBO", symbol: "1HZ25V", contractType: "ACCU", barrier: 3, tickDuration: 6, baseStake: 3.0, stakingMethod: "OSCARS_GRIND", multiplier: 1.6, winRate: 69.2, aiConfidence: 87.9, sharpe: 2.15, initialStatus: "IDLE", summary: "1-second corridor compounding with instant Z-score > 1.4 bailout." },
    { slot: 55, name: "V50 Calm-Session Accu +4%", category: "ACCUMULATOR_TURBO", symbol: "R_50", contractType: "ACCU", barrier: 4, tickDuration: 5, baseStake: 2.5, stakingMethod: "FLAT", multiplier: 1.5, winRate: 66.8, aiConfidence: 85.6, sharpe: 1.98, initialStatus: "IDLE", summary: "Runs controlled 5-tick accumulator bursts when Hurst < 0.46." },
    { slot: 56, name: "JD25 Inter-Jump Corridor Harvester", category: "ACCUMULATOR_TURBO", symbol: "JD25", contractType: "ACCU", barrier: 5, tickDuration: 5, baseStake: 2.5, stakingMethod: "FLAT", multiplier: 1.5, winRate: 67.4, aiConfidence: 86.2, sharpe: 2.02, initialStatus: "IDLE", summary: "Exploits ultra-flat ticks between rare Jump 25 Poisson events." },
    { slot: 57, name: "JD50 Quiet-Window Accumulator", category: "ACCUMULATOR_TURBO", symbol: "JD50", contractType: "ACCU", barrier: 5, tickDuration: 4, baseStake: 2.0, stakingMethod: "DALEMBERT", multiplier: 1.6, winRate: 66.1, aiConfidence: 84.7, sharpe: 1.93, initialStatus: "IDLE", summary: "4-tick rapid compounding immediately after a Jump 50 reset." },
    { slot: 58, name: "V75 Turbo Barrier +5% Sprint", category: "ACCUMULATOR_TURBO", symbol: "R_75", contractType: "ACCU", barrier: 5, tickDuration: 4, baseStake: 2.0, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.7, winRate: 64.5, aiConfidence: 85.0, sharpe: 1.95, initialStatus: "IDLE", summary: "High-growth 5% tick accumulator sprint during V75 consolidation." },
    { slot: 59, name: "1HZ50V Adaptive Range Engine", category: "ACCUMULATOR_TURBO", symbol: "1HZ50V", contractType: "ACCU", barrier: 4, tickDuration: 5, baseStake: 2.5, stakingMethod: "COMPOUND_WIN", multiplier: 1.6, winRate: 67.0, aiConfidence: 85.9, sharpe: 2.0, initialStatus: "IDLE", summary: "Dynamically scales tick target between 4 and 7 ticks." },
    { slot: 60, name: "V100 Apex Turbo Quantum Vault", category: "ACCUMULATOR_TURBO", symbol: "R_100", contractType: "ACCU", barrier: 5, tickDuration: 4, baseStake: 2.5, stakingMethod: "KELLY_FRACTIONAL", multiplier: 1.75, winRate: 65.2, aiConfidence: 88.4, sharpe: 2.18, initialStatus: "IDLE", summary: "Flagship slot-60 neural volatility filter for V100 Accumulators." },
  ];

  return blueprints;
}

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    try {
      await ensureTablesExist();

      const [{ value: botCount }] = await db
        .select({ value: count() })
        .from(derivBots);

      if (botCount >= 60) {
        return;
      }

      // 1. Account
      const [{ value: accCount }] = await db
        .select({ value: count() })
        .from(tradingAccounts);

      if (accCount === 0) {
        await db.insert(tradingAccounts).values({
          accountName: "NEXUS Deriv Institutional Desk",
          accountMode: "DEMO",
          derivAppId: "1089",
          balance: 10248.65,
          startingBalance: 10000.0,
          sessionPnl: 248.65,
          totalTrades: 42,
          winningTrades: 31,
          masterAutoTrade: true,
          autoRouteSignals: true,
          autoCalibrateArmed: true,
          autoCalibrateIntervalSec: 25,
          autoCalibrateOnArm: true,
          autoCalibrateLossTrigger: 2,
          killSwitchActive: false,
          selectedSymbol: "R_100",
          feedSource: "DERIV_WS_HYBRID",
        });
      }

      // 2. Risk Strategy
      const [{ value: riskCount }] = await db
        .select({ value: count() })
        .from(riskStrategies);

      if (riskCount === 0) {
        await db.insert(riskStrategies).values({
          activeProfileName: "UNLIMITED_NO_CAPS",
          maxDailyLoss: 0.0,
          dailyTakeProfit: 0.0,
          maxDrawdownPct: 0.0,
          maxConcurrentBots: 60,
          maxConsecutiveLosses: 0,
          maxStakeCap: 0.0,
          globalStakingOverride: "BOT_DEFAULT",
          globalMultiplierCap: 0.0,
          cooldownSeconds: 0,
          autoPauseHighVolatility: false,
          sessionLossLockTriggered: false,
          sessionProfitLockTriggered: false,
          pnlAnchor: 248.65,
          consecutiveLossCounter: 0,
          peakBalance: 10248.65,
          currentDrawdownPct: 0.0,
        });
      }

      // 3. All 60 Deriv Bots
      if (botCount === 0) {
        const blueprints = buildSixtyBotBlueprints();
        const rows = blueprints.map((bp) => {
          const botCode = `BOT-${String(bp.slot).padStart(2, "0")}`;
          const sampleTrades = bp.initialStatus === "RUNNING" ? 8 + (bp.slot % 7) : bp.slot % 5;
          const wins = Math.round((sampleTrades * bp.winRate) / 100);
          const losses = Math.max(0, sampleTrades - wins);
          const netPnl =
            sampleTrades > 0
              ? Number(((wins * bp.baseStake * 0.85 - losses * bp.baseStake * 0.65) + (bp.slot % 3) * 4.2).toFixed(2))
              : 0;

          // Build smooth 16-point cumulative sparkline
          const sparkline: number[] = [0];
          let acc = 0;
          for (let i = 1; i < 16; i++) {
            const stepDelta =
              ((bp.slot * 7 + i * 13) % 10 > 3 ? 1 : -0.75) *
              (bp.baseStake * 0.45);
            acc = Number((acc + stepDelta).toFixed(2));
            sparkline.push(acc);
          }
          if (netPnl !== 0) {
            sparkline[15] = netPnl;
          }

          const aiParams: BotAiParameters = {
            rsiPeriod: 14,
            emaFast: 9,
            emaSlow: 21,
            digitEntropyMax: 0.94,
            zScoreTrigger: 1.85,
            hurstTarget: bp.category === "RISE_FALL" ? 0.56 : 0.44,
            spikeHazardThreshold: 68,
            calibrationGeneration: 3,
          };

          return {
            botCode,
            slotNumber: bp.slot,
            name: bp.name,
            category: bp.category,
            symbol: bp.symbol,
            contractType: bp.contractType,
            barrierPrediction: bp.barrier,
            tickDuration: bp.tickDuration,
            baseStake: bp.baseStake,
            stakingMethod: bp.stakingMethod,
            martingaleMultiplier: bp.multiplier,
            currentStep: 0,
            status: bp.initialStatus,
            autoCalibrate: true,
            autoCalibratedCount: bp.initialStatus === "RUNNING" ? 2 : 0,
            aiConfidence: bp.aiConfidence,
            entryThreshold: Number((bp.aiConfidence - 8.5).toFixed(1)),
            winRate: bp.winRate,
            profitFactor: Number((1.35 + (bp.sharpe - 1.5) * 0.65).toFixed(2)),
            totalTrades: sampleTrades,
            wins,
            losses,
            netPnl,
            sharpeScore: bp.sharpe,
            maxDrawdown: Number((2.1 + (bp.slot % 5) * 0.7).toFixed(1)),
            volatilityRegime: bp.symbol.startsWith("BOOM") || bp.symbol.startsWith("CRASH") ? "HIGH" : "NORMAL",
            strategySummary: bp.summary,
            sparklineHistory: sparkline,
            aiParameters: aiParams,
          };
        });

        await db.insert(derivBots).values(rows);
      }

      // 4. Baseline AI Calibrations
      const [{ value: calCount }] = await db
        .select({ value: count() })
        .from(aiCalibrations);

      if (calCount === 0) {
        await db.insert(aiCalibrations).values([
          {
            targetScope: "ALL_60_BOTS",
            triggerType: "MANUAL",
            botCode: null,
            category: "ALL",
            symbol: "MULTI_SYNTHETIC",
            regimeDetected: "MEAN_REVERTING",
            ticksAnalyzed: 2500,
            botsCalibratedCount: 60,
            beforeWinRate: 64.2,
            afterWinRate: 68.9,
            beforeSharpe: 1.84,
            afterSharpe: 2.19,
            optimalBarrier: 3,
            optimalTickDuration: 1,
            optimalMultiplier: 1.95,
            optimalEntryThreshold: 78.5,
            monteCarloSurvivalPct: 97.8,
            lossCurve: [0.51, 0.44, 0.38, 0.33, 0.29, 0.25, 0.22, 0.19, 0.17, 0.15, 0.13, 0.118, 0.108, 0.099, 0.092, 0.086],
            summaryNotes: "Full 60-bot fleet baseline walk-forward optimization across 2,500 synthetic ticks. Locked anti-ruin multipliers and digit entropy gates.",
            applied: true,
          },
          {
            targetScope: "SELECTED_ARMED",
            triggerType: "AUTO_ON_ARM",
            botCode: "BOT-11",
            category: "DIGIT_MATCH_DIFFERS",
            symbol: "1HZ100V",
            regimeDetected: "NORMAL_FLOW",
            ticksAnalyzed: 1000,
            botsCalibratedCount: 1,
            beforeWinRate: 89.4,
            afterWinRate: 91.8,
            beforeSharpe: 2.31,
            afterSharpe: 2.64,
            optimalBarrier: 7,
            optimalTickDuration: 1,
            optimalMultiplier: 2.2,
            optimalEntryThreshold: 84.0,
            monteCarloSurvivalPct: 98.6,
            lossCurve: [0.42, 0.36, 0.31, 0.27, 0.23, 0.2, 0.18, 0.16, 0.145, 0.13, 0.118, 0.107, 0.098, 0.091, 0.085, 0.079],
            summaryNotes: "Isolated cold-digit 7 (<4.5% rolling frequency) on 1HZ100V with transition suppression.",
            applied: true,
          },
        ]);
      }

      // 5. Initial Trading Signals
      const [{ value: sigCount }] = await db
        .select({ value: count() })
        .from(tradingSignals);

      if (sigCount === 0) {
        const ranked = generateRankedSignals(12);
        await db.insert(tradingSignals).values(
          ranked.map((s) => ({
            ...s,
            status: "ACTIVE",
          }))
        );
      }

      // 6. Initial Trade Executions
      const [{ value: execCount }] = await db
        .select({ value: count() })
        .from(tradeExecutions);

      if (execCount === 0) {
        await db.insert(tradeExecutions).values([
          {
            tradeRef: "DRV-890411",
            botCode: "BOT-01",
            botName: "V100 Over-2 Entropy Sniper",
            symbol: "R_100",
            contractType: "DIGITOVER",
            directionLabel: "OVER 2",
            barrier: "2",
            tickDuration: 1,
            stake: 2.0,
            payoutPct: 40.5,
            entrySpot: 1842.14,
            exitSpot: 1842.58,
            exitDigit: 8,
            won: true,
            pnl: 0.81,
            executionSource: "AUTOTRADE",
            stakingStep: 0,
          },
          {
            tradeRef: "DRV-890412",
            botCode: "BOT-11",
            botName: "1HZ100V Cold-Digit Differs Alpha",
            symbol: "1HZ100V",
            contractType: "DIGITDIFF",
            directionLabel: "DIFFERS 7",
            barrier: "7",
            tickDuration: 1,
            stake: 5.0,
            payoutPct: 9.6,
            entrySpot: 984.62,
            exitSpot: 984.93,
            exitDigit: 3,
            won: true,
            pnl: 0.48,
            executionSource: "AUTOTRADE",
            stakingStep: 0,
          },
          {
            tradeRef: "DRV-890413",
            botCode: "BOT-41",
            botName: "Boom 1000 Poisson Spike Harvester",
            symbol: "BOOM1000",
            contractType: "CALL",
            directionLabel: "RISE (CALL)",
            barrier: null,
            tickDuration: 5,
            stake: 2.5,
            payoutPct: 118.5,
            entrySpot: 13841.102,
            exitSpot: 13859.844,
            exitDigit: 4,
            won: true,
            pnl: 2.96,
            executionSource: "AUTOTRADE",
            stakingStep: 0,
          },
          {
            tradeRef: "DRV-890414",
            botCode: "BOT-21",
            botName: "V100 Markov Even Reversion",
            symbol: "R_100",
            contractType: "DIGITEVEN",
            directionLabel: "EVEN PARITY",
            barrier: null,
            tickDuration: 1,
            stake: 2.0,
            payoutPct: 95.4,
            entrySpot: 1843.11,
            exitSpot: 1842.95,
            exitDigit: 5,
            won: false,
            pnl: -2.0,
            executionSource: "AUTOTRADE",
            stakingStep: 0,
          },
          {
            tradeRef: "DRV-890415",
            botCode: "BOT-21",
            botName: "V100 Markov Even Reversion",
            symbol: "R_100",
            contractType: "DIGITEVEN",
            directionLabel: "EVEN PARITY",
            barrier: null,
            tickDuration: 1,
            stake: 3.96,
            payoutPct: 95.4,
            entrySpot: 1842.95,
            exitSpot: 1843.44,
            exitDigit: 4,
            won: true,
            pnl: 3.78,
            executionSource: "AUTOTRADE",
            stakingStep: 1,
          },
          {
            tradeRef: "DRV-890416",
            botCode: "BOT-31",
            botName: "V75 EMA-9/21 Impulse Call",
            symbol: "R_75",
            contractType: "CALL",
            directionLabel: "RISE (CALL)",
            barrier: null,
            tickDuration: 5,
            stake: 3.0,
            payoutPct: 95.2,
            entrySpot: 128440.125,
            exitSpot: 128489.612,
            exitDigit: 2,
            won: true,
            pnl: 2.86,
            executionSource: "SIGNAL_ONE_CLICK",
            stakingStep: 0,
          },
        ]);
      }
    } finally {
      seedPromise = null;
    }
  })();

  return seedPromise;
}
