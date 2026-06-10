import { useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { api } from "../api";
import { money, moneyFull, monthLabel, num } from "../format";
import type { Distribution, Neighborhood, TrendPoint } from "../types";

const GRID = "#2a3642";
const TOOLTIP_STYLE = { background: "#171e26", border: "1px solid #2a3642", borderRadius: 8 } as const;

export default function DashboardPage() {
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>([]);
  const [selectedId, setSelectedId] = useState<number | undefined>(undefined);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [dist, setDist] = useState<Distribution | null>(null);
  const [ranking, setRanking] = useState<{ name: string; borough: string; median_ppsf: number }[]>([]);

  useEffect(() => {
    api.neighborhoods().then((ns) => setNeighborhoods(ns.filter((n) => n.sales_count > 0))).catch(() => {});
    api.neighborhoodsGeojson(isoMonthsAgo(12)).then((fc) => {
      const rows = fc.features
        .map((f) => f.properties as { name: string; borough: string; median_ppsf: number | null; sales_count: number })
        .filter((p) => p.median_ppsf != null && p.sales_count >= 30)
        .map((p) => ({ name: p.name, borough: p.borough, median_ppsf: Number(p.median_ppsf) }))
        .sort((a, b) => b.median_ppsf - a.median_ppsf);
      setRanking(rows);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    api.trends(selectedId, 48).then(setTrend).catch(() => setTrend([]));
    api.distributionFor(selectedId, isoMonthsAgo(12)).then(setDist).catch(() => setDist(null));
  }, [selectedId]);

  const trendData = useMemo(
    () => trend.map((t) => ({
      ...t,
      label: monthLabel(t.month),
      median_price: t.median_price != null ? Number(t.median_price) : null,
      median_ppsf: t.median_ppsf != null ? Number(t.median_ppsf) : null,
    })),
    [trend],
  );

  const distData = useMemo(() => {
    if (!dist) return [];
    const span = (dist.hi - dist.lo) / 30;
    return dist.bins.map((b) => ({
      label: money(dist.lo + span * (b.bucket - 0.5)),
      count: b.count,
    }));
  }, [dist]);

  const latest = trendData.length ? trendData[trendData.length - 1] : null;
  const yearAgo = trendData.length > 12 ? trendData[trendData.length - 13] : null;
  const yoy = latest?.median_price && yearAgo?.median_price
    ? ((latest.median_price - yearAgo.median_price) / yearAgo.median_price) * 100
    : null;
  const scopeName = selectedId
    ? neighborhoods.find((n) => n.id === selectedId)?.name ?? "Neighborhood"
    : "All NYC";

  return (
    <div className="dashboard">
      <div className="dash-controls">
        <select value={selectedId ?? ""} onChange={(e) => setSelectedId(e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">All NYC (citywide)</option>
          {neighborhoods.map((n) => (
            <option key={n.id} value={n.id}>{n.borough} — {n.name} ({num(n.sales_count)} sales)</option>
          ))}
        </select>
      </div>

      <div className="stat-strip">
        <div className="stat-card">
          <div className="k">{scopeName} · median sale</div>
          <div className="v">{latest?.median_price ? money(latest.median_price) : "—"}</div>
          {yoy != null && (
            <div className={`d ${yoy >= 0 ? "up" : "down"}`}>
              {yoy >= 0 ? "▲" : "▼"} {Math.abs(yoy).toFixed(1)}% vs. a year ago
            </div>
          )}
        </div>
        <div className="stat-card">
          <div className="k">Median $/ft²</div>
          <div className="v">{latest?.median_ppsf ? moneyFull(latest.median_ppsf) : "—"}</div>
          <div className="d">latest month with data</div>
        </div>
        <div className="stat-card">
          <div className="k">Sales last month</div>
          <div className="v">{latest ? num(latest.sales_count) : "—"}</div>
          <div className="d">market velocity</div>
        </div>
      </div>

      <div className="chart-grid">
        <div className="chart-card">
          <h3>Median sale price over time</h3>
          <div className="hint">{scopeName}, monthly, arm's-length sales only</div>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={trendData} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 11 }} minTickGap={28} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => money(v)} width={56} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => moneyFull(Number(v))} />
              <Line type="monotone" dataKey="median_price" name="Median price" stroke="#4fc3f7" strokeWidth={2} dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>Median price per ft² over time</h3>
          <div className="hint">{scopeName}, sales with known floor area</div>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={trendData} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 11 }} minTickGap={28} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => `$${v}`} width={50} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => `$${Number(v).toLocaleString()} / ft²`} />
              <Line type="monotone" dataKey="median_ppsf" name="Median $/ft²" stroke="#ffb74d" strokeWidth={2} dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>Sales volume per month</h3>
          <div className="hint">{scopeName} — how fast the market is moving</div>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={trendData} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 11 }} minTickGap={28} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} width={50} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => num(Number(v))} />
              <Bar dataKey="sales_count" name="Sales" fill="#66bb6a" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>Price distribution (last 12 months)</h3>
          <div className="hint">{scopeName}, p1–p99 of sale prices</div>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={distData} margin={{ top: 5, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 10 }} minTickGap={22} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} width={50} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => num(Number(v))} />
              <Bar dataKey="count" name="Sales" fill="#4fc3f7" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card" style={{ gridColumn: "1 / -1" }}>
          <h3>Most expensive neighborhoods — median $/ft² (last 12 months)</h3>
          <div className="hint">NTAs with at least 30 sales reporting floor area</div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={ranking.slice(0, 25)} margin={{ top: 5, right: 10, bottom: 60, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke="#8da2b5" tick={{ fontSize: 10, angle: -38, textAnchor: "end" } as never} interval={0} height={70} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => `$${v}`} width={50} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => `$${Number(v).toLocaleString()} / ft²`} />
              <Bar dataKey="median_ppsf" name="Median $/ft²" fill="#ffb74d" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function isoMonthsAgo(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}
