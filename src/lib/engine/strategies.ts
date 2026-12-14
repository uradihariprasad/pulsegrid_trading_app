/**
 * PULSEGRID 2.0 — MOMENTUM MASTER: five strategy-based discovery groups.
 *
 * All five consume the SAME shared RankRow computation. There is no per-strategy
 * indicator recalculation — each strategy only evaluates its own eligibility
 * predicate against the shared evidence.
 *
 * AND/OR LOGIC IS EXACT. A missing condition is never treated as satisfied:
 * e.g. STRONG_BULLISH requires FUTURES_CONFIRMED, so a stock with unavailable
 * futures data cannot enter the group no matter how strong its momentum.
 *
 * Legitimate overlap is allowed: a stock may appear in several groups.
 */
import type { RankRow } from "./momentum-master";

export type StrategyId =
  | "STRONG_BULLISH_MOMENTUM"
  | "STRONG_BEARISH_MOMENTUM"
  | "BULLISH_BREAKOUT"
  | "BEARISH_BREAKDOWN"
  | "MOMENTUM_REVERSAL";

export interface StrategyDef {
  id: StrategyId;
  title: string;
  classification: string;
  tone: "green" | "red" | "amber";
  /** the exact mandatory filter combination, rendered for the UI */
  criteria: string[];
  /** the predicate — every condition must return true (strict AND) */
  test: (r: RankRow) => boolean;
  /** conditions that failed, for explainability */
  failures: (r: RankRow) => string[];
}

const STRONG = 45;
const isBull = (r: RankRow) => r.direction === "BULLISH";
const isBear = (r: RankRow) => r.direction === "BEARISH";
const accel = (r: RankRow) => r.acceleration === "ACCELERATING";
const weakening = (r: RankRow) => r.acceleration === "DECELERATING";
const highConf = (r: RankRow) => r.confidence === "HIGH_CONFIDENCE";
/**
 * FUTURES CONFIRMED is direction-specific: the positioning must be COMPATIBLE
 * with the group direction. SHORT_COVERING drives price UP, so it can never
 * confirm a BEARISH group; LONG_BUILDUP can never confirm one either.
 */
const futConfirmedBull = (r: RankRow) =>
  r.futuresAvailable && /^(LONG_BUILDUP|SHORT_COVERING)$/.test(r.futuresPositioning ?? "");
const futConfirmedBear = (r: RankRow) =>
  r.futuresAvailable && /^(SHORT_BUILDUP|LONG_UNWINDING)$/.test(r.futuresPositioning ?? "");
const optsConfirmed = (r: RankRow) => r.optionsAvailable;
const strongMom = (r: RankRow) => r.strength >= STRONG;
/** Resistance-side setup (for bullish breakout groups). */
const breakoutSetup = (r: RankRow) =>
  /^(BREAKOUT_ATTEMPT|BREAKOUT_ACCEPTED|APPROACHING_RESISTANCE)$/.test(r.breakoutStatus ?? "");
/** Support-side setup (for bearish breakdown groups). */
const breakdownSetup = (r: RankRow) =>
  /^(BREAKDOWN_ATTEMPT|BREAKDOWN_ACCEPTED|APPROACHING_SUPPORT)$/.test(r.breakoutStatus ?? "");
const reversalCandidate = (r: RankRow) => r.scenarioKinds.includes("REVERSAL");

// (breakoutCandidate removed — replaced by side-specific breakoutSetup/breakdownSetup)

/** Structure agreement — price action must support the direction. */
const bullStructure = (r: RankRow) => r.structureTrend === "UP" || (r.structureTrend == null && r.vwapSide === "ABOVE");
const bearStructure = (r: RankRow) => r.structureTrend === "DOWN" || (r.structureTrend == null && r.vwapSide === "BELOW");
/** Positioning that is COMPATIBLE with the direction (never contradictory). */
const bullFut = (r: RankRow) => /^(LONG_BUILDUP|SHORT_COVERING)$/.test(r.futuresPositioning ?? "");
const bearFut = (r: RankRow) => /^(SHORT_BUILDUP|LONG_UNWINDING)$/.test(r.futuresPositioning ?? "");
/** Options positioning supporting the bias (CE unwinding / PE writing for bull). */
const bullOptions = (r: RankRow) => r.optionsAvailable && (r.peSessionOi ?? 0) > 0 || (r.optionsAvailable && (r.ceSessionOi ?? 0) < 0);
const bearOptions = (r: RankRow) => r.optionsAvailable && (r.ceSessionOi ?? 0) > 0 || (r.optionsAvailable && (r.peSessionOi ?? 0) < 0);
const participation = (r: RankRow) => r.rvol == null ? false : r.rvol >= 1.0;

export const STRATEGIES: StrategyDef[] = [
  {
    id: "STRONG_BULLISH_MOMENTUM",
    title: "STRONG BULLISH MOMENTUM",
    classification: "BUY CANDIDATES",
    tone: "green",
    criteria: ["BULLISH", "STRONG MOMENTUM", "ACCELERATING", "HIGH CONFIDENCE", "FUTURES CONFIRMED"],
    test: (r) => isBull(r) && strongMom(r) && accel(r) && highConf(r) && futConfirmedBull(r),
    failures: (r) => {
      const f: string[] = [];
      if (!isBull(r)) f.push("not BULLISH");
      if (!strongMom(r)) f.push(`momentum ${r.strength} < ${STRONG}`);
      if (!accel(r)) f.push("not ACCELERATING");
      if (!highConf(r)) f.push(`confidence ${r.confidence}`);
      if (!futConfirmedBull(r)) f.push(r.futuresAvailable ? `futures ${r.futuresPositioning} does not confirm a bullish group` : "futures data unavailable");
      return f;
    },
  },
  {
    id: "STRONG_BEARISH_MOMENTUM",
    title: "STRONG BEARISH MOMENTUM",
    classification: "SELL CANDIDATES",
    tone: "red",
    criteria: ["BEARISH", "STRONG MOMENTUM", "ACCELERATING", "HIGH CONFIDENCE", "FUTURES CONFIRMED"],
    test: (r) => isBear(r) && strongMom(r) && accel(r) && highConf(r) && futConfirmedBear(r),
    failures: (r) => {
      const f: string[] = [];
      if (!isBear(r)) f.push("not BEARISH");
      if (!strongMom(r)) f.push(`momentum ${r.strength} < ${STRONG}`);
      if (!accel(r)) f.push("not ACCELERATING");
      if (!highConf(r)) f.push(`confidence ${r.confidence}`);
      if (!futConfirmedBear(r)) f.push(r.futuresAvailable ? `futures ${r.futuresPositioning} does not confirm a bearish group` : "futures data unavailable");
      return f;
    },
  },
  {
    id: "BULLISH_BREAKOUT",
    title: "BULLISH BREAKOUT OPPORTUNITIES",
    classification: "BREAKOUT WATCHLIST",
    tone: "green",
    criteria: ["BULLISH", "BREAKOUT CANDIDATES", "ACCELERATING", "OPTIONS CONFIRMED"],
    test: (r) => isBull(r) && breakoutSetup(r) && accel(r) && optsConfirmed(r),
    failures: (r) => {
      const f: string[] = [];
      if (!isBull(r)) f.push("not BULLISH");
      if (!breakoutSetup(r)) f.push(`no resistance-side breakout setup (${r.breakoutStatus})`);
      if (!accel(r)) f.push("not ACCELERATING");
      if (!optsConfirmed(r)) f.push("options data unavailable");
      return f;
    },
  },
  {
    id: "BEARISH_BREAKDOWN",
    title: "BEARISH BREAKDOWN OPPORTUNITIES",
    classification: "BREAKDOWN WATCHLIST",
    tone: "red",
    criteria: ["BEARISH", "BREAKOUT CANDIDATES", "ACCELERATING", "OPTIONS CONFIRMED"],
    test: (r) => isBear(r) && breakdownSetup(r) && accel(r) && optsConfirmed(r),
    failures: (r) => {
      const f: string[] = [];
      if (!isBear(r)) f.push("not BEARISH");
      if (!breakdownSetup(r)) f.push(`no support-side breakdown setup (${r.breakoutStatus})`);
      if (!accel(r)) f.push("not ACCELERATING");
      if (!optsConfirmed(r)) f.push("options data unavailable");
      return f;
    },
  },
  {
    id: "MOMENTUM_REVERSAL",
    title: "MOMENTUM REVERSAL OPPORTUNITIES",
    classification: "REVERSAL WATCHLIST",
    tone: "amber",
    criteria: ["REVERSAL CANDIDATES", "WEAKENING", "HIGH CONFIDENCE"],
    test: (r) => reversalCandidate(r) && weakening(r) && highConf(r),
    failures: (r) => {
      const f: string[] = [];
      if (!reversalCandidate(r)) f.push("no reversal scenario in evidence");
      if (!weakening(r)) f.push("momentum not weakening");
      if (!highConf(r)) f.push(`confidence ${r.confidence}`);
      return f;
    },
  },
];

export interface StrategyMatch {
  strategy: StrategyId;
  title: string;
  classification: string;
  tone: "green" | "red" | "amber";
  criteria: string[];
  /** evidence that SUPPORTS qualification (may be absent while still qualifying) */
  supporting: string[];
  /** mandatory criteria that did NOT hold — empty for members */
  unmet: string[];
}

/**
 * Evaluate every strategy for one stock. Returns all groups it belongs to,
 * plus the supporting-evidence breakdown used for explainability.
 */
export function evaluateStrategies(r: RankRow): { memberships: StrategyMatch[]; supporting: string[] } {
  const supporting: string[] = [];
  if (isBull(r)) supporting.push("Bullish directional momentum");
  if (isBear(r)) supporting.push("Bearish directional momentum");
  if (strongMom(r)) supporting.push(`Strong momentum (${r.strength})`);
  if (accel(r)) supporting.push("Momentum accelerating");
  if (highConf(r)) supporting.push("High data confidence");
  if (futConfirmedBull(r) || futConfirmedBear(r))
    supporting.push(`Futures ${r.futuresPositioning.replaceAll("_", " ").toLowerCase()} (direction-compatible)`);
  if (optsConfirmed(r)) supporting.push(`Options positioning available (CE ${r.ceSessionOi ?? "n/a"} · PE ${r.peSessionOi ?? "n/a"})`);
  if (participation(r)) supporting.push(`Participation ${r.rvol!.toFixed(2)}× RVOL`);
  if (r.structureTrend) supporting.push(`Structure ${r.structureTrend}`);
  if (r.vwapSide) supporting.push(`Price ${r.vwapSide === "ABOVE" ? "above" : "below"} VWAP`);
  if (r.breakoutStatus && r.breakoutStatus !== "NONE") supporting.push(r.breakoutStatus.replaceAll("_", " "));

  const memberships: StrategyMatch[] = STRATEGIES.filter((s) => s.test(r)).map((s) => ({
    strategy: s.id, title: s.title, classification: s.classification, tone: s.tone,
    criteria: s.criteria, supporting: supporting.slice(0, 6), unmet: [],
  }));
  return { memberships, supporting };
}

/** Combined-table helper: membership labels per symbol, no duplicate records. */
export function strategyLabels(r: RankRow): string[] {
  return STRATEGIES.filter((s) => s.test(r)).map((s) => s.title);
}
