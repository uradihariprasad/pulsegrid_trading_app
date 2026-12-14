import { store } from "@/lib/market/store";
import { ensureWorkerStarted } from "@/lib/worker";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  ensureWorkerStarted();
  // Warm the chains for the highest-momentum names before evaluating, so the
  // Trade Finder has real contract data rather than silently skipping symbols
  // whose option chain has not been collected yet.
  if (store.masterLoadedAt) {
    const ranked = store.momentumRankingPayload();
    if (ranked && "available" in ranked && ranked.available) {
      const leaders = [...(ranked.bullish ?? []), ...(ranked.bearish ?? [])].map((r) => r.symbol);
      const budget = Math.min(leaders.length, 8);
      for (const sym of leaders.slice(0, budget)) {
        const expiry = store.expiriesOf(sym)[0];
        if (expiry) await store.refreshChain(sym, expiry).catch(() => undefined);
      }
    }
  }
  return Response.json(store.tradeFinderPayload());
}
