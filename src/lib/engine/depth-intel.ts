/**
 * PULSEGRID 2.0 — PART 5: order-book / liquidity intelligence.
 *
 * DATA-INTEGRITY RULES (enforced, not advisory):
 *  - Depth levels are DISPLAYED RESTING ORDERS. They are never executed trades.
 *  - No aggressor-side trade data exists in the Upstox feed, so genuine CVD,
 *    executed delta and institutional identity are UNAVAILABLE — never inferred.
 *  - Everything derived here is an ESTIMATE derived from book state, labelled as
 *    such, and requires price/other corroboration before being treated as
 *    confirmation of anything.
 *  - Missing or stale data yields null, never zero and never a fabricated signal.
 */
import { clamp } from "./indicators";
import type { DepthLevel } from "@/lib/market/feed";

export interface DepthIntel {
  topOfBook: { bid: number | null; ask: number | null; bidQty: number | null; askQty: number | null } | null;
  /** total displayed bid / ask quantity across all levels */
  totalBidQty: number;
  totalAskQty: number;
  /** totalBid / totalAsk — >1 leans bid-heavy */
  imbalanceRatio: number | null;
  /** -1..1 normalised multi-level imbalance */
  multiLevelImbalance: number | null;
  /** share of total bid quantity held by the largest single level, 0..1 */
  bidConcentration: number | null;
  askConcentration: number | null;
  largestBidWall: { price: number; qty: number } | null;
  largestAskWall: { price: number; qty: number } | null;
  /** quantity-weighted mean price of displayed bids / asks */
  bidVwap: number | null;
  askVwap: number | null;
  levels: number;
  availability: "LIVE" | "STALE" | "UNAVAILABLE";
  sourceTs: number | null;
  estimates: string[];
  unavailable: string[];
}

export function analyseDepth(depth: { bids: DepthLevel[]; asks: DepthLevel[] } | null | undefined, sourceTs: number | null | undefined, now = Date.now()): DepthIntel | null {
  if (!depth || (!depth.bids.length && !depth.asks.length))
    return {
      topOfBook: null, totalBidQty: 0, totalAskQty: 0, imbalanceRatio: null, multiLevelImbalance: null,
      bidConcentration: null, askConcentration: null, largestBidWall: null, largestAskWall: null,
      bidVwap: null, askVwap: null, levels: 0, availability: "UNAVAILABLE", sourceTs: null,
      estimates: [], unavailable: ["no depth data in the current feed tick"],
    };

  const bids = depth.bids.filter((b) => b.bidPrice != null && b.bidQty != null);
  const asks = depth.asks.filter((a) => a.askPrice != null && a.askQty != null);
  const totalBidQty = bids.reduce((s, b) => s + (b.bidQty ?? 0), 0);
  const totalAskQty = asks.reduce((s, a) => s + (a.askQty ?? 0), 0);
  const estimates: string[] = [];
  const unavailable: string[] = [];

  // disclosed on every path: the provider supplies no per-level order counts
  unavailable.push("Order counts per level are not supplied by the provider — left null, not invented");
  if (!totalBidQty || !totalAskQty) {
    unavailable.push("one side of the book is empty — imbalance undefined");
    return {
      topOfBook: bids.length || asks.length
        ? { bid: bids[0]?.bidPrice ?? null, ask: asks[0]?.askPrice ?? null, bidQty: bids[0]?.bidQty ?? null, askQty: asks[0]?.askQty ?? null }
        : null,
      totalBidQty, totalAskQty, imbalanceRatio: null, multiLevelImbalance: null,
      bidConcentration: null, askConcentration: null, largestBidWall: null, largestAskWall: null,
      bidVwap: null, askVwap: null, levels: bids.length + asks.length,
      availability: sourceTs && now - sourceTs < 60_000 ? "LIVE" : "STALE",
      sourceTs: sourceTs ?? null, estimates, unavailable,
    };
  }

  const imbalanceRatio = Math.round((totalBidQty / Math.max(totalAskQty, 1)) * 100) / 100;
  // normalised multi-level imbalance: (bid-ask)/(bid+ask), -1..1
  const multiLevelImbalance = Math.round(clamp((totalBidQty - totalAskQty) / (totalBidQty + totalAskQty), -1, 1) * 1000) / 1000;

  const wall = (rows: { price: number; qty: number }[]) => {
    if (!rows.length) return null;
    const best = rows.reduce((a, b) => (b.qty > a.qty ? b : a));
    return { price: Math.round(best.price * 100) / 100, qty: Math.round(best.qty) };
  };
  const largestBidWall = wall(bids.map((b) => ({ price: b.bidPrice as number, qty: b.bidQty as number })));
  const largestAskWall = wall(asks.map((a) => ({ price: a.askPrice as number, qty: a.askQty as number })));

  const concentration = (total: number, rows: { qty: number }[]) => {
    if (!total || !rows.length) return null;
    const biggest = Math.max(...rows.map((r) => r.qty));
    return Math.round((biggest / total) * 1000) / 1000;
  };
  const bidConcentration = concentration(totalBidQty, bids.map((b) => ({ qty: b.bidQty as number })));
  const askConcentration = concentration(totalAskQty, asks.map((a) => ({ qty: a.askQty as number })));

  const wavg = (rows: { price: number; qty: number }[], total: number) => {
    if (!total || !rows.length) return null;
    return Math.round((rows.reduce((s, r) => s + r.price * r.qty, 0) / total) * 100) / 100;
  };
  const bidVwap = wavg(bids.map((b) => ({ price: b.bidPrice as number, qty: b.bidQty as number })), totalBidQty);
  const askVwap = wavg(asks.map((a) => ({ price: a.askPrice as number, qty: a.askQty as number })), totalAskQty);

  estimates.push("Multi-level imbalance is an ESTIMATE from displayed resting orders — not executed aggression");
  estimates.push("A large wall is NOT confirmation of support/resistance without price reaction");
  unavailable.push("Executed trades, aggressor-side classification, true CVD and delta: UNAVAILABLE (Upstox feed supplies no trade prints)");
  unavailable.push("Cancelled vs replenished liquidity cannot be distinguished from book snapshots alone");

  return {
    topOfBook: { bid: bids[0]?.bidPrice ?? null, ask: asks[0]?.askPrice ?? null, bidQty: bids[0]?.bidQty ?? null, askQty: asks[0]?.askQty ?? null },
    totalBidQty, totalAskQty, imbalanceRatio, multiLevelImbalance,
    bidConcentration, askConcentration, largestBidWall, largestAskWall, bidVwap, askVwap,
    levels: bids.length + asks.length,
    availability: sourceTs && now - sourceTs < 60_000 ? "LIVE" : "STALE",
    sourceTs: sourceTs ?? null, estimates, unavailable,
  };
}
