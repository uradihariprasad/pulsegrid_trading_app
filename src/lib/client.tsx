"use client";

/**
 * PULSEGRID 2.0 — frontend data layer.
 * The UI only renders typed API/SSE responses; it never computes
 * authoritative trading intelligence.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type J = Record<string, any>;

export interface QuoteCell {
  ltp: number;
  chgPct: number;
  volume: number;
  freshness: string;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  vwap: number;
}
export type QuotesMap = Record<string, QuoteCell>;

// Quotes reference shared with useApi for stale-AUTH fast-retry
let _quotesRef: { current: Record<string, unknown> } = { current: {} };
/**
 * Live-data revision counter — incremented on every applied quote frame.
 * Used ONLY by components that genuinely need sub-second price display; the
 * data panels deliberately do NOT subscribe to it, because re-fetching the
 * whole app on every tick would re-run the entire tree. Data panels refresh
 * on their own 30-second API poll (see DATA_REFRESH_MS).
 */
let _liveRevision = 0;
export function liveRevision(): number {
  return _liveRevision;
}

/**
 * API data-refresh interval. With the context split in place (useApp for
 * stable state, useQuotes for live prices), a 5s poll no longer re-renders
 * the whole app — only the specific panel whose data changed re-renders.
 * This gives near-real-time data updates without the blast-radius problem.
 */
export const DATA_REFRESH_MS = 5_000;

export function useApi<T = J>(path: string | null, refreshMs = 0, opts: { keepPrevious?: boolean } = {}): { data: T | null; error: string | null; loading: boolean; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let sequence = 0;
    // PART 1.1 — the path IS the request identity (symbol, timeframe, range are
    // all encoded in it). Changing it must immediately invalidate the previous
    // response so old-symbol candles can never be rendered under a new heading.
    if (!opts.keepPrevious) {
      setData(null);
      setError(null);
    }
    setLoading(true);

    const load = async (initial = false) => {
      const seq = ++sequence;
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error(`${res.status}`);
        const j = (await res.json()) as T;
        if (alive && seq === sequence) {
          setData(j);
          setError(null);
          setLoading(false);
        }
        const jAny = j as Record<string, unknown>;
        if (jAny?.available === false && jAny?.code === "AUTH" && Object.keys(_quotesRef.current ?? {}).length > 0) {
          if (alive && refreshMs > 0) {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => void load(false), 400);
            return;
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError" && alive && seq === sequence) {
          setError((e as Error).message);
          setLoading(false);
        }
      } finally {
        if (alive && refreshMs > 0 && seq === sequence) {
          timer = setTimeout(() => void load(false), refreshMs);
        }
        void initial;
      }
    };
    void load(true);

    return () => {
      alive = false;
      sequence++;
      controller?.abort();   // PART 1.1 — abort the in-flight request on change
      if (timer) clearTimeout(timer);
    };
  }, [path, refreshMs, nonce, opts.keepPrevious]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, refresh };
}

/* ---------------------------------------------------------------- SSE --- */
export function usePulseStream() {
  const [quotes, setQuotes] = useState<QuotesMap>({});
  const [meta, setMeta] = useState<{ provider: string; marketPhase: string; ts: number }>({ provider: "…", marketPhase: "…", ts: 0 });
  const [connected, setConnected] = useState(false);
  const [lastAlert, setLastAlert] = useState<J | null>(null);
  const esRef = useRef<EventSource | null>(null);
  // ---- render-rate control -----------------------------------------------
  // The feed can push many frames per second. Applying each one directly
  // re-renders the entire application tree at that rate, which makes scrolling
  // (especially on mobile) janky and slows navigation. We buffer the latest
  // frame and flush at most FLUSH_MS; the store also throttles server-side.
  const pendingRef = useRef<{ quotes: QuotesMap; meta: { provider: string; marketPhase: string; ts: number } } | null>(null);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const FLUSH_MS = 1_000;

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const connect = () => {
      if (closed) return;
      const es = new EventSource("/api/stream");
      esRef.current = es;
      es.addEventListener("hello", () => setConnected(true));
      es.addEventListener("quotes", (ev) => {
        try {
          const p = JSON.parse((ev as MessageEvent).data);
          pendingRef.current = { quotes: p.quotes ?? {}, meta: { provider: p.provider, marketPhase: p.marketPhase, ts: p.ts } };
          if (flushTimer.current) return;
          flushTimer.current = setTimeout(() => {
            flushTimer.current = null;
            const buf = pendingRef.current;
            if (!buf) return;
            pendingRef.current = null;
            setQuotes(buf.quotes);
            setMeta(buf.meta);
            _liveRevision++;
          }, FLUSH_MS);
        } catch {
          /* ignore malformed frame */
        }
      });
      es.addEventListener("alert", (ev) => {
        try {
          setLastAlert(JSON.parse((ev as MessageEvent).data));
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("ping", () => setConnected(true));
      es.onerror = () => {
        setConnected(false);
        es.close();
        retry = setTimeout(connect, 4000);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (flushTimer.current) clearTimeout(flushTimer.current);
      flushTimer.current = null;
      esRef.current?.close();
    };
  }, []);

  return { quotes, meta, connected, lastAlert };
}

/* ------------------------------------------------------------ viewport -- */
/** Reactive breakpoint helper so charts/tables size correctly on phones. */
export function useBreakpoint(): { isMobile: boolean; isTablet: boolean; width: number } {
  const [w, setW] = useState(1440);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return { isMobile: w < 640, isTablet: w >= 640 && w < 1024, width: w };
}

/* --------------------------------------------------------------- context - */
export interface AppState {
  /** true once live market data is actually flowing */
  dataLive: boolean;
  reloadTick: number;
  symbol: string;
  setSymbol: (s: string) => void;
  tf: string;
  setTf: (t: string) => void;
  expiry: string | null;
  setExpiry: (e: string | null) => void;
  workspaceSymbol: string | null;
  openWorkspace: (s: string) => void;
  closeWorkspace: () => void;
  quotes: QuotesMap;
  provider: string;
  marketPhase: string;
  streamConnected: boolean;
  lastAlert: J | null;
}

/**
 * PART 8 — context split.
 *
 * Previously ONE context held both stable app state (symbol/timeframe) and
 * fast-changing live quotes. Because the provider wraps the whole tree, every
 * quote flush re-rendered ALL 23 consumers — the entire webapp re-ran on every
 * tick. The context is therefore split:
 *
 *   AppCtx   — STABLE: selected symbol, timeframe, expiry, workspace, actions.
 *              Changes only when the user navigates.
 *   QuotesCtx — LIVE: quotes, provider, phase, stream state, last alert.
 *              Changes as data arrives (~1/s).
 *
 * Components that only read app state (tables, panels, charts) re-render on
 * their own 30-second API poll, never on quote arrival. Only components that
 * actually display live prices call useQuotes().
 */
const AppCtx = createContext<AppState | null>(null);
const QuotesCtx = createContext<LiveState | null>(null);

export interface LiveState {
  quotes: QuotesMap;
  provider: string;
  marketPhase: string;
  streamConnected: boolean;
  lastAlert: J | null;
}

export function PulseProvider({ children }: { children: ReactNode }) {
  const [symbol, setSymbol] = useState("NIFTY");
  const [tf, setTf] = useState("5m");
  const [expiry, setExpiry] = useState<string | null>(null);
  const [workspaceSymbol, setWorkspaceSymbol] = useState<string | null>(null);
  const { quotes, meta, connected, lastAlert } = usePulseStream();
  const [dataLive, setDataLive] = useState(false);

  /**
   * Track whether live data is flowing (no page reload — see history below:
   * an earlier reload-on-transition caused an endless reload loop).
   */
  useEffect(() => {
    _quotesRef.current = quotes;
    setDataLive(Object.keys(quotes).length > 0);
  }, [quotes]);

  const appValue = useMemo<AppState>(
    () => ({
      dataLive,
      reloadTick: 0,
      symbol,
      setSymbol,
      tf,
      setTf,
      expiry,
      setExpiry,
      workspaceSymbol,
      openWorkspace: setWorkspaceSymbol,
      closeWorkspace: () => setWorkspaceSymbol(null),
      quotes: EMPTY_QUOTES,
      provider: meta.provider,
      marketPhase: meta.marketPhase,
      streamConnected: connected,
      lastAlert,
    }),
    [dataLive, symbol, tf, expiry, workspaceSymbol],
  );

  const liveValue = useMemo<LiveState>(
    () => ({ quotes, provider: meta.provider, marketPhase: meta.marketPhase, streamConnected: connected, lastAlert }),
    [quotes, meta, connected, lastAlert],
  );

  return (
    <AppCtx.Provider value={appValue}>
      <QuotesCtx.Provider value={liveValue}>{children}</QuotesCtx.Provider>
    </AppCtx.Provider>
  );
}

const EMPTY_QUOTES: QuotesMap = {};

export function useApp(): AppState {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error("useApp outside provider");
  return ctx;
}

/** Live market state — ONLY for components that display real-time prices. */
export function useQuotes(): LiveState {
  const ctx = useContext(QuotesCtx);
  if (!ctx) throw new Error("useQuotes outside provider");
  return ctx;
}

/* -------------------------------------------------------------- url helper */
/**
 * Build an API URL with CORRECTLY ENCODED query params. Every value is passed
 * through encodeURIComponent so symbols containing "&" (M&M, GVT&D), spaces or
 * hyphens keep their exact identity instead of splitting the query string.
 */
export function apiUrl(path: string, params: Record<string, string | number | null | undefined> = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === "") continue;
    qs.set(k, String(v));
  }
  const q = qs.toString();
  return q ? `${path}?${q}` : path;
}

/* ------------------------------------------------------------- formatters */
export const fmt = (n: number | null | undefined, dp = 2): string =>
  n == null || Number.isNaN(n) ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: dp });

export const fmtPct = (n: number | null | undefined): string =>
  n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;

export const fmtInt = (n: number | null | undefined): string => {
  if (n == null) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return `${Math.round(n)}`;
};

export const fmtChg = (n: number | null | undefined): string => {
  if (n == null) return "N/A";
  return `${n > 0 ? "+" : n < 0 ? "-" : ""}${fmtInt(Math.abs(n))}`;
};

export function istTime(ts?: number): string {
  const d = ts ? new Date(ts) : new Date();
  return d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });
}

export function clsColor(v: number | null | undefined): string {
  if (v == null) return "text-grey";
  return v > 0 ? "text-green" : v < 0 ? "text-red" : "text-txt-dim";
}

export const freshnessColor: Record<string, string> = {
  LIVE: "text-green",
  DELAYED: "text-amber",
  HISTORICAL: "text-grey",
  STALE: "text-amber",
  UNAVAILABLE: "text-red",
};
