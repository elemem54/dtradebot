export interface DerivSymbolSpec {
  symbol: string;
  label: string;
  shortLabel: string;
  group: "VOLATILITY" | "VOLATILITY_1S" | "BOOM_CRASH" | "JUMP";
  basePrice: number;
  pipSize: number; // number of decimal places
  volatilityPct: number;
  tickIntervalMs: number;
  spikeDirection?: "UP" | "DOWN";
  avgTicksPerSpike?: number;
}

export const DERIV_SYMBOLS: DerivSymbolSpec[] = [
  {
    symbol: "R_10",
    label: "Volatility 10 Index",
    shortLabel: "V10",
    group: "VOLATILITY",
    basePrice: 6412.452,
    pipSize: 3,
    volatilityPct: 10,
    tickIntervalMs: 2000,
  },
  {
    symbol: "R_25",
    label: "Volatility 25 Index",
    shortLabel: "V25",
    group: "VOLATILITY",
    basePrice: 2894.118,
    pipSize: 3,
    volatilityPct: 25,
    tickIntervalMs: 2000,
  },
  {
    symbol: "R_50",
    label: "Volatility 50 Index",
    shortLabel: "V50",
    group: "VOLATILITY",
    basePrice: 418.7642,
    pipSize: 4,
    volatilityPct: 50,
    tickIntervalMs: 2000,
  },
  {
    symbol: "R_75",
    label: "Volatility 75 Index",
    shortLabel: "V75",
    group: "VOLATILITY",
    basePrice: 128450.642,
    pipSize: 3,
    volatilityPct: 75,
    tickIntervalMs: 2000,
  },
  {
    symbol: "R_100",
    label: "Volatility 100 Index",
    shortLabel: "V100",
    group: "VOLATILITY",
    basePrice: 1842.36,
    pipSize: 2,
    volatilityPct: 100,
    tickIntervalMs: 2000,
  },
  {
    symbol: "1HZ10V",
    label: "Volatility 10 (1s) Index",
    shortLabel: "1HZ10V",
    group: "VOLATILITY_1S",
    basePrice: 9120.48,
    pipSize: 2,
    volatilityPct: 10,
    tickIntervalMs: 1000,
  },
  {
    symbol: "1HZ25V",
    label: "Volatility 25 (1s) Index",
    shortLabel: "1HZ25V",
    group: "VOLATILITY_1S",
    basePrice: 4512.82,
    pipSize: 2,
    volatilityPct: 25,
    tickIntervalMs: 1000,
  },
  {
    symbol: "1HZ50V",
    label: "Volatility 50 (1s) Index",
    shortLabel: "1HZ50V",
    group: "VOLATILITY_1S",
    basePrice: 1589.14,
    pipSize: 2,
    volatilityPct: 50,
    tickIntervalMs: 1000,
  },
  {
    symbol: "1HZ75V",
    label: "Volatility 75 (1s) Index",
    shortLabel: "1HZ75V",
    group: "VOLATILITY_1S",
    basePrice: 7490.55,
    pipSize: 2,
    volatilityPct: 75,
    tickIntervalMs: 1000,
  },
  {
    symbol: "1HZ100V",
    label: "Volatility 100 (1s) Index",
    shortLabel: "1HZ100V",
    group: "VOLATILITY_1S",
    basePrice: 984.72,
    pipSize: 2,
    volatilityPct: 100,
    tickIntervalMs: 1000,
  },
  {
    symbol: "BOOM500",
    label: "Boom 500 Index",
    shortLabel: "BOOM 500",
    group: "BOOM_CRASH",
    basePrice: 4628.345,
    pipSize: 3,
    volatilityPct: 65,
    tickIntervalMs: 1000,
    spikeDirection: "UP",
    avgTicksPerSpike: 500,
  },
  {
    symbol: "BOOM1000",
    label: "Boom 1000 Index",
    shortLabel: "BOOM 1000",
    group: "BOOM_CRASH",
    basePrice: 13842.912,
    pipSize: 3,
    volatilityPct: 55,
    tickIntervalMs: 1000,
    spikeDirection: "UP",
    avgTicksPerSpike: 1000,
  },
  {
    symbol: "CRASH500",
    label: "Crash 500 Index",
    shortLabel: "CRASH 500",
    group: "BOOM_CRASH",
    basePrice: 5219.674,
    pipSize: 3,
    volatilityPct: 65,
    tickIntervalMs: 1000,
    spikeDirection: "DOWN",
    avgTicksPerSpike: 500,
  },
  {
    symbol: "CRASH1000",
    label: "Crash 1000 Index",
    shortLabel: "CRASH 1000",
    group: "BOOM_CRASH",
    basePrice: 9415.228,
    pipSize: 3,
    volatilityPct: 55,
    tickIntervalMs: 1000,
    spikeDirection: "DOWN",
    avgTicksPerSpike: 1000,
  },
  {
    symbol: "JD25",
    label: "Jump 25 Index",
    shortLabel: "JD25",
    group: "JUMP",
    basePrice: 1945.62,
    pipSize: 2,
    volatilityPct: 25,
    tickIntervalMs: 1000,
  },
  {
    symbol: "JD50",
    label: "Jump 50 Index",
    shortLabel: "JD50",
    group: "JUMP",
    basePrice: 3420.18,
    pipSize: 2,
    volatilityPct: 50,
    tickIntervalMs: 1000,
  },
  {
    symbol: "JD75",
    label: "Jump 75 Index",
    shortLabel: "JD75",
    group: "JUMP",
    basePrice: 8824.91,
    pipSize: 2,
    volatilityPct: 75,
    tickIntervalMs: 1000,
  },
  {
    symbol: "JD100",
    label: "Jump 100 Index",
    shortLabel: "JD100",
    group: "JUMP",
    basePrice: 5110.44,
    pipSize: 2,
    volatilityPct: 100,
    tickIntervalMs: 1000,
  },
];

export const SYMBOL_MAP: Record<string, DerivSymbolSpec> = Object.fromEntries(
  DERIV_SYMBOLS.map((s) => [s.symbol, s])
);

export type BotCategory =
  | "DIGIT_OVER_UNDER"
  | "DIGIT_MATCH_DIFFERS"
  | "EVEN_ODD"
  | "RISE_FALL"
  | "BOOM_CRASH_SPIKE"
  | "ACCUMULATOR_TURBO";

export const BOT_CATEGORIES: {
  id: BotCategory;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "DIGIT_OVER_UNDER",
    label: "Digit Over / Under",
    shortLabel: "OVER/UNDER",
    description: "Statistical last-digit barrier skew & entropy compression bots",
  },
  {
    id: "DIGIT_MATCH_DIFFERS",
    label: "Digit Match / Differs",
    shortLabel: "MATCH/DIFF",
    description: "High-hit-rate cold-digit differs snipers & hot-cluster match hunters",
  },
  {
    id: "EVEN_ODD",
    label: "Even / Odd Parity",
    shortLabel: "EVEN/ODD",
    description: "Markov parity streak exhaustion & chi-square equilibrium bots",
  },
  {
    id: "RISE_FALL",
    label: "Rise / Fall Directional",
    shortLabel: "RISE/FALL",
    description: "EMA/RSI micro-momentum & Bollinger mean-reversion tick engines",
  },
  {
    id: "BOOM_CRASH_SPIKE",
    label: "Boom & Crash Spike",
    shortLabel: "SPIKE ENGINE",
    description: "Poisson hazard-rate spike catchers & post-spike drift scalpers",
  },
  {
    id: "ACCUMULATOR_TURBO",
    label: "Accumulator & Turbo",
    shortLabel: "ACCUMULATOR",
    description: "Low-volatility range compounding & jump-regime breakout bots",
  },
];

const OVER_PAYOUTS: Record<number, number> = {
  0: 9.6,
  1: 23.2,
  2: 40.5,
  3: 63.5,
  4: 95.4,
  5: 143.0,
  6: 222.5,
  7: 382.0,
  8: 805.0,
};

const UNDER_PAYOUTS: Record<number, number> = {
  9: 9.6,
  8: 23.2,
  7: 40.5,
  6: 63.5,
  5: 95.4,
  4: 143.0,
  3: 222.5,
  2: 382.0,
  1: 805.0,
};

export function getContractPayoutPct(
  contractType: string,
  barrier?: number | null,
  symbol?: string
): number {
  switch (contractType) {
    case "DIGITDIFF":
      return 9.6;
    case "DIGITMATCH":
      return 805.0;
    case "DIGITEVEN":
    case "DIGITODD":
      return 95.4;
    case "DIGITOVER": {
      const b = barrier ?? 3;
      return OVER_PAYOUTS[Math.max(0, Math.min(8, b))] ?? 63.5;
    }
    case "DIGITUNDER": {
      const b = barrier ?? 6;
      return UNDER_PAYOUTS[Math.max(1, Math.min(9, b))] ?? 63.5;
    }
    case "CALL":
    case "PUT": {
      if (symbol?.startsWith("BOOM") || symbol?.startsWith("CRASH")) {
        return 118.5;
      }
      return 95.2;
    }
    case "ACCU":
      return 44.0;
    default:
      return 92.0;
  }
}

export function formatContractLabel(
  contractType: string,
  barrier?: number | null
): string {
  switch (contractType) {
    case "DIGITOVER":
      return `OVER ${barrier ?? 3}`;
    case "DIGITUNDER":
      return `UNDER ${barrier ?? 6}`;
    case "DIGITDIFF":
      return `DIFFERS ${barrier ?? 7}`;
    case "DIGITMATCH":
      return `MATCHES ${barrier ?? 4}`;
    case "DIGITEVEN":
      return "EVEN PARITY";
    case "DIGITODD":
      return "ODD PARITY";
    case "CALL":
      return "RISE (CALL)";
    case "PUT":
      return "FALL (PUT)";
    case "ACCU":
      return `ACCU +${barrier ?? 3}%`;
    default:
      return contractType;
  }
}

export interface RiskPreset {
  id: string;
  label: string;
  tagline: string;
  maxDailyLoss: number;
  dailyTakeProfit: number;
  maxDrawdownPct: number;
  maxConcurrentBots: number;
  maxConsecutiveLosses: number;
  maxStakeCap: number;
  globalStakingOverride: string;
  globalMultiplierCap: number;
  cooldownSeconds: number;
  autoPauseHighVolatility: boolean;
}

export const RISK_PRESETS: RiskPreset[] = [
  {
    id: "UNLIMITED_NO_CAPS",
    label: "Unlimited (No Caps)",
    tagline: "Zero capital guardrails • Uncapped stakes, multipliers & recovery steps",
    maxDailyLoss: 0,
    dailyTakeProfit: 0,
    maxDrawdownPct: 0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 0,
    maxStakeCap: 0,
    globalStakingOverride: "BOT_DEFAULT",
    globalMultiplierCap: 0,
    cooldownSeconds: 0,
    autoPauseHighVolatility: false,
  },
  {
    id: "CONSERVATIVE_SHIELD",
    label: "Conservative Shield",
    tagline: "Capital preservation • Flat / low recovery • Strict 5% DD lock • All 60 open",
    maxDailyLoss: 120,
    dailyTakeProfit: 240,
    maxDrawdownPct: 5.0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 3,
    maxStakeCap: 25,
    globalStakingOverride: "FLAT",
    globalMultiplierCap: 1.35,
    cooldownSeconds: 35,
    autoPauseHighVolatility: true,
  },
  {
    id: "INSTITUTIONAL_QUANT",
    label: "Institutional Quant",
    tagline: "Balanced 60-bot fleet • Capped recovery • 12% DD guardrail",
    maxDailyLoss: 250,
    dailyTakeProfit: 500,
    maxDrawdownPct: 12.0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 5,
    maxStakeCap: 80,
    globalStakingOverride: "BOT_DEFAULT",
    globalMultiplierCap: 2.2,
    cooldownSeconds: 20,
    autoPauseHighVolatility: true,
  },
  {
    id: "DALEMBERT_RECOVERY",
    label: "D'Alembert Smooth",
    tagline: "Linear arithmetic recovery (+1 unit loss / -1 unit win) • All 60 open",
    maxDailyLoss: 200,
    dailyTakeProfit: 400,
    maxDrawdownPct: 9.0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 6,
    maxStakeCap: 45,
    globalStakingOverride: "DALEMBERT",
    globalMultiplierCap: 1.5,
    cooldownSeconds: 15,
    autoPauseHighVolatility: true,
  },
  {
    id: "KELLY_OPTIMAL",
    label: "Fractional Kelly AI",
    tagline: "Half-Kelly dynamic sizing scaled by live AI win-rate edge • All 60 open",
    maxDailyLoss: 300,
    dailyTakeProfit: 650,
    maxDrawdownPct: 14.0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 5,
    maxStakeCap: 100,
    globalStakingOverride: "KELLY_FRACTIONAL",
    globalMultiplierCap: 2.0,
    cooldownSeconds: 15,
    autoPauseHighVolatility: true,
  },
  {
    id: "AGGRESSIVE_SCALPER",
    label: "Full Fleet Scalper (60x)",
    tagline: "High-frequency 60-bot tick harvesting • Expanded stop/profit bands",
    maxDailyLoss: 600,
    dailyTakeProfit: 1200,
    maxDrawdownPct: 22.0,
    maxConcurrentBots: 60,
    maxConsecutiveLosses: 7,
    maxStakeCap: 180,
    globalStakingOverride: "MARTINGALE",
    globalMultiplierCap: 2.5,
    cooldownSeconds: 8,
    autoPauseHighVolatility: false,
  },
];
