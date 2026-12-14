/**
 * PULSEGRID 2.0 — MODULE 5: sideways / consolidation detection.
 *
 * No single indicator decides this. The classifier requires agreement across
 * several independent families (displacement, range compression, VWAP
 * behaviour, participation, momentum) and reports which families agreed.
 *
 * States distinguish a confirmed range from a tight consolidation that may
 * be resolving, so Trade Finder can reject the former and watch the latter.
 */
import type { Candle } from "./types";
import { clamp } from "./indicators";

export type SidewaysState =
  | "CONFIRMED_SIDEWAYS"
  | "TIGHT_CONSOLIDATION"
  | "MOMENTUM_COMPRESSION"
  | "EARLY_BREAKOUT_ATTEMPT"
  | "CONFIRMED_BREAKOUT"
  | "DIRECTIONAL";

export interface SidewaysResult {
  state: SidewaysState;
  /** 0..1 — how many sideways families agree */
  agreement: number;
  /** families that scored sideways */
  sidewaysEvidence: string[];
  /** families that scored directional */
  directionalEvidence: string[];
  reasons: string[];
  rangeLow: number | null;
  rangeHigh: number | null;
  atr: number | null;
  /** ATR trend over the window: declining ATR supports compression */
  atrTrend: "DECLINING" | "EXPANDING" | "STABLE" | null;
}

export interface SidewaysInput {
  candles: Candle[];
  atr: number | null;
  rvol: number | null;
  fmpiValue: number | null;
  vwapDistPct: number | null;
  structureTrend: "UP" | "DOWN" | "RANGE" | null;
}

export function detectSideways(inp: SidewaysInput): SidewaysResult {
  const { candles } = inp;
  const empty: SidewaysResult = {
    state: "DIRECTIONAL", agreement: 0, sidewaysEvidence: [], directionalEvidence: [],
    reasons: ["insufficient candles"], rangeLow: null, rangeHigh: null, atr: inp.atr, atrTrend: null,
  };
  if (candles.length < 20) return empty;

  const atr = inp.atr ?? (candles[candles.length - 1].c * 0.005);
  const win = candles.slice(-30);
  const rangeHigh = Math.max(...win.map((c) => c.h));
  const rangeLow = Math.min(...win.map((c) => c.l));
  const last = candles[candles.length - 1].c;
  const sideEv: string[] = [];
  const dirEv: string[] = [];

  // ---- 1. ATR-normalised displacement ------------------------------------
  const displacement = Math.abs(candles[candles.length - 1].c - candles[Math.max(0, candles.length - 11)].c);
  const dispAtr = displacement / Math.max(atr, 1e-9);
  if (dispAtr < 1.2) sideEv.push(`low 10-bar displacement (${dispAtr.toFixed(2)} ATR)`);
  else dirEv.push(`strong displacement (${dispAtr.toFixed(2)} ATR)`);

  // ---- 2. range width vs ATR --------------------------------------------
  const widthAtr = (rangeHigh - rangeLow) / Math.max(atr, 1e-9);
  if (widthAtr < 4) sideEv.push(`narrow range (${widthAtr.toFixed(1)} ATR wide)`);
  else dirEv.push(`wide range (${widthAtr.toFixed(1)} ATR)`);

  // ---- 3. ATR trend (declining volatility = compression) -----------------
  let atrTrend: SidewaysResult["atrTrend"] = null;
  if (candles.length >= 40) {
    const trueRange = (i: number) => Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - candles[i - 1].c), Math.abs(candles[i].l - candles[i - 1].c));
    const a1 = Array.from({ length: 10 }, (_, k) => trueRange(candles.length - 20 - k)).reduce((s, v) => s + v, 0) / 10;
    const a2 = Array.from({ length: 10 }, (_, k) => trueRange(candles.length - k - 1)).reduce((s, v) => s + v, 0) / 10;
    const diff = (a2 - a1) / Math.max(a1, 1e-9);
    atrTrend = diff < -0.12 ? "DECLINING" : diff > 0.12 ? "EXPANDING" : "STABLE";
    if (atrTrend === "DECLINING") sideEv.push("ATR declining (volatility compression)");
    if (atrTrend === "EXPANDING") dirEv.push("ATR expanding (volatility release)");
  }

  // ---- 4. VWAP behaviour: repeated crossing = range ----------------------
  if (inp.vwapDistPct != null) {
    const vAtr = (inp.vwapDistPct / 100) / Math.max(atr / candles[candles.length - 1].c, 1e-9);
    if (Math.abs(vAtr) < 0.6) sideEv.push(`price hugging VWAP (${vAtr.toFixed(2)} ATR away)`);
    else dirEv.push(`clearly off VWAP (${vAtr.toFixed(2)} ATR)`);
  }

  // ---- 5. structure ------------------------------------------------------
  if (inp.structureTrend === "RANGE") sideEv.push("swing structure classified RANGE");
  else if (inp.structureTrend) dirEv.push(`swing structure ${inp.structureTrend}`);

  // ---- 6. participation --------------------------------------------------
  if (inp.rvol != null) {
    if (inp.rvol < 0.85) sideEv.push(`below-normal participation (RVOL ${inp.rvol.toFixed(2)}×)`);
    else if (inp.rvol > 1.4) dirEv.push(`above-normal participation (RVOL ${inp.rvol.toFixed(2)}×)`);
  }

  // ---- 7. momentum: weak/mixed FMPI supports sideways --------------------
  if (inp.fmpiValue != null) {
    if (Math.abs(inp.fmpiValue) < 12) sideEv.push(`weak FMPI (${inp.fmpiValue.toFixed(0)})`);
    else dirEv.push(`directional FMPI (${inp.fmpiValue.toFixed(0)})`);
  }

  const agreement = sideEv.length / Math.max(sideEv.length + dirEv.length, 1);

  // ---- state resolution --------------------------------------------------
  let state: SidewaysState;
  const breakout = dispAtr >= 2 && inp.rvol != null && inp.rvol > 1.3 &&
    (last >= rangeHigh - atr * 0.2 || last <= rangeLow + atr * 0.2);
  if (breakout) state = inp.rvol != null && inp.rvol > 1.6 ? "CONFIRMED_BREAKOUT" : "EARLY_BREAKOUT_ATTEMPT";
  else if (agreement >= 0.7 && widthAtr < 2.5 && atrTrend === "DECLINING") state = "TIGHT_CONSOLIDATION";
  else if (agreement >= 0.7) state = "CONFIRMED_SIDEWAYS";
  else if (agreement >= 0.55) state = "MOMENTUM_COMPRESSION";
  else state = "DIRECTIONAL";

  return {
    state, agreement: Math.round(agreement * 100) / 100,
    sidewaysEvidence: sideEv, directionalEvidence: dirEv,
    reasons: [...sideEv, ...dirEv],
    rangeLow: Math.round(rangeLow * 100) / 100,
    rangeHigh: Math.round(rangeHigh * 100) / 100,
    atr: Math.round(atr * 100) / 100, atrTrend,
  };
}

/** Trade Finder helper: is this symbol sideways enough to reject? */
export function isSidewaysForTrading(r: SidewaysResult): boolean {
  return r.state === "CONFIRMED_SIDEWAYS" || r.state === "TIGHT_CONSOLIDATION" || r.state === "MOMENTUM_COMPRESSION";
}
