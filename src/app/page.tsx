"use client";

/** Market Overview — exchange breadth, index snapshot and market leaders. */
import { useMemo } from "react";
import { useApi, useApp, fmt, fmtPct, fmtInt, clsColor, type J, DATA_REFRESH_MS } from "@/lib/client";
import { Panel, Badge, Loading, Empty, NoData, isUnavailable, FreshnessDot } from "@/components/ui";

function QuoteTable({ title, rows, onPick, kind = "normal" }: { title: string; rows: J[]; onPick: (s: string) => void; kind?: "normal" | "volume" | "fmpi" }) {
  return (
    <Panel title={title} pad={false}>
      {!rows.length ? <Empty label="No provider data available yet" /> : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr>{["Symbol", "LTP", "Chg %", ...(kind === "volume" ? ["Volume", "RVOL"] : kind === "fmpi" ? ["FMPI", "Positioning"] : ["Futures", "RVOL"])].map((h) => <th className="pg-th" key={h}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.symbol} onClick={() => onPick(r.symbol)} className="pg-row-hover cursor-pointer">
              <td className="pg-td font-bold">{r.symbol}</td>
              <td className="pg-td tnum">{fmt(r.ltp)}</td>
              <td className={`pg-td tnum ${clsColor(r.chgPct)}`}>{fmtPct(r.chgPct)}</td>
              {kind === "volume" ? <><td className="pg-td tnum">{fmtInt(r.volume)}</td><td className="pg-td tnum">{r.rvol == null ? "—" : Number(r.rvol).toFixed(2) + "×"}</td></>
                : kind === "fmpi" ? <><td className="pg-td tnum">{r.fmpi == null ? "—" : Math.round(r.fmpi)}</td><td className="pg-td">{r.classification ?? "—"}</td></>
                : <><td className="pg-td">{r.fut ?? "—"}</td><td className="pg-td tnum">{r.rvol == null ? "—" : Number(r.rvol).toFixed(2) + "×"}</td></>}
            </tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export default function MarketOverviewPage() {
  const { data, loading } = useApi<J>("/api/intel/overview", DATA_REFRESH_MS);
  const { openWorkspace } = useApp();
  const indices = useMemo(() => data && !isUnavailable(data) ? (data.indices ?? []) : [], [data]);
  if (loading && !data) return <Loading label="Loading market overview" />;
  if (!data || isUnavailable(data)) return <Panel title="Market Overview"><NoData reason={data && isUnavailable(data) ? data.reason : "Waiting for Upstox market snapshot"} code={data?.code} /></Panel>;

  const cards = [
    ["Advances", data.breadth?.advances ?? 0, "text-green"],
    ["Declines", data.breadth?.declines ?? 0, "text-red"],
    ["Unchanged", data.breadth?.unchanged ?? 0, "text-txt"],
    ["Futures Long Build-up", data.futuresPositioning?.long ?? 0, "text-green"],
    ["Futures Short Build-up", data.futuresPositioning?.short ?? 0, "text-red"],
    ["With Futures Data", `${data.coverage?.withFutures ?? 0}/${data.coverage?.total ?? 0}`, "text-blue"],
  ];
  return <div className="space-y-2.5">
    <Panel title="Market Overview" sub="NSE F&O universe · provider-sourced snapshot" right={<FreshnessDot f={data.freshness} />}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={String(data.sentiment?.state ?? "").includes("Bullish") ? "green" : String(data.sentiment?.state ?? "").includes("Bearish") ? "red" : "amber"}>Market sentiment: {data.sentiment?.state ?? "—"}</Badge>
        <span className="text-[10px] text-txt-dim">Score {data.sentiment?.score ?? "—"} · {data.sentiment?.families?.join(" · ") ?? "No evidence"}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {cards.map(([label, value, tone]) => <div key={String(label)} className="rounded border border-border bg-panel2 p-2"><div className="text-[9px] uppercase tracking-wider text-grey">{label}</div><div className={`mt-1 text-[16px] font-bold tnum ${tone}`}>{value}</div></div>)}
      </div>
      <div className="mt-2 text-[9px] text-grey">{data.sentiment?.missing ?? ""}</div>
    </Panel>

    <Panel title="Index Snapshot" pad={false}>
      <div className="grid gap-2 p-2 sm:grid-cols-2 xl:grid-cols-4">{indices.map((x: J) => <button key={x.symbol} onClick={() => openWorkspace(x.symbol)} className="rounded border border-border bg-panel2 p-3 text-left hover:border-blue/40">
        <div className="text-[10px] font-semibold text-grey">{x.symbol}</div><div className="mt-1 flex items-baseline justify-between gap-2"><span className="tnum text-lg font-bold">{fmt(x.ltp)}</span><span className={`tnum text-[11px] font-semibold ${clsColor(x.chgPct)}`}>{fmtPct(x.chgPct)}</span></div><div className="mt-1 text-[9px] text-grey">{x.freshness ?? data.freshness ?? "HISTORICAL"}</div>
      </button>)}</div>
    </Panel>

    <div className="grid gap-2.5 xl:grid-cols-2">
      <QuoteTable title="Top Gainers" rows={data.gainers ?? []} onPick={openWorkspace} />
      <QuoteTable title="Top Losers" rows={data.losers ?? []} onPick={openWorkspace} />
      <QuoteTable title="Most Active by Volume" rows={data.mostActive ?? []} onPick={openWorkspace} kind="volume" />
      <QuoteTable title="High Relative Volume" rows={data.highRvol ?? []} onPick={openWorkspace} kind="volume" />
      <QuoteTable title="Strong FMPI" rows={data.strongFmpi ?? []} onPick={openWorkspace} kind="fmpi" />
      <Panel title="Futures Positioning"><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Long Build-up",data.futuresPositioning?.long ?? 0],["Short Build-up",data.futuresPositioning?.short ?? 0],["Short Covering",data.futuresPositioning?.sc ?? 0],["Long Unwinding",data.futuresPositioning?.lu ?? 0]].map(([k,v]) => <div key={String(k)} className="rounded bg-panel2 p-2"><div className="text-[9px] text-grey">{k}</div><div className="tnum text-lg font-bold">{v}</div></div>)}</div></Panel>
    </div>
    <div className="text-right text-[9px] text-grey">Snapshot updated {data.ts ? new Date(data.ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"} IST</div>
  </div>;
}
