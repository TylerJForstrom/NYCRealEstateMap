import { useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line,
  LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis, ZAxis,
} from "recharts";
import { api } from "../api";
import { money, moneyFull, monthLabel, num } from "../format";
import type {
  MomentumResponse, MomentumRow, RepeatSalesResponse, SeasonalityRow, TypeTrendRow,
} from "../types";
import { GROUP_LABELS } from "../types";

const GRID = "#2a3642";
const TOOLTIP_STYLE = { background: "#171e26", border: "1px solid #2a3642", borderRadius: 8 } as const;
const BOROUGH_COLORS: Record<string, string> = {
  Manhattan: "#4fc3f7",
  Brooklyn: "#ffb74d",
  Queens: "#66bb6a",
  Bronx: "#ef5350",
  "Staten Island": "#ba68c8",
};
const TYPE_COLORS: Record<string, string> = {
  one_family: "#66bb6a",
  two_family: "#4db6ac",
  three_family: "#9ccc65",
  condo: "#4fc3f7",
  coop: "#ffb74d",
};
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function InsightsPage() {
  const [momentum, setMomentum] = useState<MomentumResponse | null>(null);
  const [repeat, setRepeat] = useState<RepeatSalesResponse | null>(null);
  const [seasonality, setSeasonality] = useState<SeasonalityRow[]>([]);
  const [typeTrends, setTypeTrends] = useState<TypeTrendRow[]>([]);

  useEffect(() => {
    api.momentum().then(setMomentum).catch(() => {});
    api.repeatSales().then(setRepeat).catch(() => {});
    api.seasonality().then(setSeasonality).catch(() => {});
    api.typeTrends().then(setTypeTrends).catch(() => {});
  }, []);

  const rows = momentum?.rows ?? [];
  const medianPpsf = useMemo(() => {
    if (!rows.length) return 0;
    const s = [...rows.map((r) => Number(r.cur_ppsf))].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }, [rows]);

  const risers = useMemo(() => rows.slice(0, 12), [rows]); // API returns sorted desc
  const fallers = useMemo(() => [...rows].slice(-12).reverse(), [rows]);
  const valuePicks = useMemo(
    () => rows.filter((r) => Number(r.cur_ppsf) < medianPpsf && r.ppsf_change > 0)
      .sort((a, b) => b.ppsf_change - a.ppsf_change).slice(0, 12),
    [rows, medianPpsf],
  );

  const liquidity = useMemo(() => {
    const acc: Record<string, { cur: number; prev: number }> = {};
    for (const r of rows) {
      acc[r.borough] ??= { cur: 0, prev: 0 };
      acc[r.borough].cur += r.cur_n;
      acc[r.borough].prev += r.prev_n;
    }
    return Object.entries(acc).map(([borough, v]) => ({
      borough,
      change: v.prev ? Math.round(((v.cur - v.prev) / v.prev) * 1000) / 10 : 0,
    })).sort((a, b) => b.change - a.change);
  }, [rows]);

  const seasonData = useMemo(
    () => seasonality.map((s) => ({ ...s, label: MONTH_NAMES[s.month - 1], median_ppsf: Number(s.median_ppsf) })),
    [seasonality],
  );

  const typeSeries = useMemo(() => {
    const byMonth: Record<string, Record<string, number | string>> = {};
    for (const t of typeTrends) {
      byMonth[t.month] ??= { month: t.month, label: monthLabel(t.month) };
      byMonth[t.month][t.group] = Number(t.median_price);
    }
    return Object.values(byMonth).sort((a, b) => String(a.month).localeCompare(String(b.month)));
  }, [typeTrends]);

  const hottest = risers[0];
  const coolest = rows.length ? rows[rows.length - 1] : undefined;
  const bestLongTerm = repeat?.neighborhoods?.[0];
  const bestValue = valuePicks[0];

  return (
    <div className="dashboard">
      <div className="insights-header">
        <h2>Market Insights</h2>
        <p>
          Trailing 12 months vs. the 12 before, anchored at the latest recorded sale
          ({momentum?.anchor ?? "…"}). Arm's-length sales only; outliers excluded;
          $/ft² stats require 30+ size-reporting sales per period.
        </p>
      </div>

      <div className="stat-strip">
        <div className="stat-card accent-up">
          <div className="k">🔥 Hottest market</div>
          <div className="v">{hottest?.name ?? "—"}</div>
          <div className="d up">▲ {hottest?.ppsf_change}% $/ft² YoY · {hottest?.borough}</div>
        </div>
        <div className="stat-card accent-down">
          <div className="k">🧊 Cooling fastest</div>
          <div className="v">{coolest?.name ?? "—"}</div>
          <div className="d down">▼ {coolest?.ppsf_change}% $/ft² YoY · {coolest?.borough}</div>
        </div>
        <div className="stat-card">
          <div className="k">💎 Value + momentum</div>
          <div className="v">{bestValue?.name ?? "—"}</div>
          <div className="d">
            {bestValue ? `${moneyFull(bestValue.cur_ppsf)}/ft² (below city median) · ▲${bestValue.ppsf_change}%` : ""}
          </div>
        </div>
        <div className="stat-card">
          <div className="k">🏆 Best realized returns</div>
          <div className="v">{bestLongTerm?.name ?? "—"}</div>
          <div className="d">
            {bestLongTerm ? `+${bestLongTerm.annualized}%/yr over ${bestLongTerm.pairs} repeat sales` : ""}
          </div>
        </div>
      </div>

      <div className="chart-grid">
        <div className="chart-card" style={{ gridColumn: "1 / -1" }}>
          <h3>Where to buy: price level vs. momentum</h3>
          <div className="hint">
            Each dot is a neighborhood. Right = expensive, up = appreciating.
            The sweet spot is <b>upper-left</b>: cheaper than the city median ({moneyFull(medianPpsf)}/ft²) and rising.
            Lower-right (expensive and falling) is where buyers should be careful. Dot size = sales volume.
          </div>
          <ResponsiveContainer width="100%" height={420}>
            <ScatterChart margin={{ top: 10, right: 24, bottom: 10, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="cur_ppsf" type="number" name="$/ft²" stroke="#8da2b5"
                tick={{ fontSize: 11 }} tickFormatter={(v) => `$${Math.round(v)}`}
                domain={["dataMin - 50", "dataMax + 80"]} />
              <YAxis dataKey="ppsf_change" type="number" name="YoY %" stroke="#8da2b5"
                tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} width={48} />
              <ZAxis dataKey="cur_n" range={[40, 320]} name="sales" />
              <ReferenceLine x={medianPpsf} stroke="#8da2b5" strokeDasharray="5 4"
                label={{ value: "city median $/ft²", fill: "#8da2b5", fontSize: 11, position: "insideTopRight" }} />
              <ReferenceLine y={0} stroke="#8da2b5" strokeDasharray="5 4" />
              <Tooltip content={<QuadrantTooltip />} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {Object.entries(BOROUGH_COLORS).map(([b, color]) => (
                <Scatter key={b} name={b} data={rows.filter((r) => r.borough === b)}
                  fill={color} fillOpacity={0.75} stroke="rgba(0,0,0,.4)" />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>Rising fastest — $/ft² YoY</h3>
          <div className="hint">Top 12 neighborhoods by 12-month $/ft² growth</div>
          <MoversChart data={risers} color="#66bb6a" />
        </div>

        <div className="chart-card">
          <h3>Falling fastest — $/ft² YoY</h3>
          <div className="hint">Watch for value traps: falling prices often come with falling volume</div>
          <MoversChart data={fallers} color="#ef5350" />
        </div>

        <div className="chart-card">
          <h3>Best value with momentum</h3>
          <div className="hint">Below the citywide median $/ft² <i>and</i> appreciating — the upper-left quadrant</div>
          <table className="rank-table">
            <thead>
              <tr><th>Neighborhood</th><th>Borough</th><th>$/ft²</th><th>Median sale</th><th>YoY</th></tr>
            </thead>
            <tbody>
              {valuePicks.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="dim">{r.borough}</td>
                  <td>{moneyFull(r.cur_ppsf)}</td>
                  <td>{money(r.cur_price)}</td>
                  <td className="up">+{r.ppsf_change}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="chart-card">
          <h3>Realized returns by borough</h3>
          <div className="hint">
            Median annualized appreciation from {num(repeat?.citywide.pairs)} properties that sold twice
            (≥2-year holding, flips excluded). Citywide: <b>{repeat?.citywide.annualized}%/yr</b>.
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={repeat?.boroughs ?? []} margin={{ top: 18, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="borough" stroke="#8da2b5" tick={{ fontSize: 11.5 }} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} width={42} />
              <Tooltip contentStyle={TOOLTIP_STYLE}
                formatter={(v: number, _n, item) => [`${v}%/yr over ${num((item.payload as { pairs: number }).pairs)} pairs`, "median return"]} />
              <Bar dataKey="annualized" radius={[3, 3, 0, 0]}>
                <LabelList dataKey="annualized" position="top" formatter={(v: number) => `${v}%`}
                  style={{ fill: "#e8eef4", fontSize: 11 }} />
                {(repeat?.boroughs ?? []).map((b) => (
                  <Cell key={b.borough} fill={BOROUGH_COLORS[b.borough] ?? "#4fc3f7"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <table className="rank-table" style={{ marginTop: 10 }}>
            <thead>
              <tr><th>Long-term winners</th><th>Borough</th><th>Return/yr</th><th>Pairs</th></tr>
            </thead>
            <tbody>
              {(repeat?.neighborhoods ?? []).slice(0, 6).map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="dim">{r.borough}</td>
                  <td className={r.annualized >= 0 ? "up" : "down"}>{r.annualized >= 0 ? "+" : ""}{r.annualized}%</td>
                  <td className="dim">{r.pairs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="chart-card">
          <h3>Market liquidity by borough</h3>
          <div className="hint">
            Change in sales volume, last 12 months vs. prior. Rising volume confirms a trend;
            falling volume + falling prices is the classic "don't catch the knife" signal.
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={liquidity} margin={{ top: 18, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="borough" stroke="#8da2b5" tick={{ fontSize: 11.5 }} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} width={42} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => [`${v}%`, "volume YoY"]} />
              <ReferenceLine y={0} stroke="#8da2b5" />
              <Bar dataKey="change" radius={[3, 3, 0, 0]}>
                <LabelList dataKey="change" position="top" formatter={(v: number) => `${v}%`}
                  style={{ fill: "#e8eef4", fontSize: 11 }} />
                {liquidity.map((b) => (
                  <Cell key={b.borough} fill={b.change >= 0 ? "#66bb6a" : "#ef5350"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>Seasonality — when to shop</h3>
          <div className="hint">
            Average closings and median $/ft² by calendar month (2022–present).
            Closings lag contracts by ~2–3 months: a February closing was usually a November/December deal.
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={seasonData} margin={{ top: 5, right: 6, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 11 }} />
              <YAxis yAxisId="vol" stroke="#8da2b5" tick={{ fontSize: 11 }} width={46} />
              <YAxis yAxisId="ppsf" orientation="right" stroke="#ffb74d" tick={{ fontSize: 11 }}
                tickFormatter={(v) => `$${v}`} width={46} domain={["auto", "auto"]} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="vol" dataKey="avg_sales" name="avg closings" fill="#2d6f8e" radius={[3, 3, 0, 0]} />
              <Line yAxisId="ppsf" dataKey="median_ppsf" name="median $/ft²" stroke="#ffb74d" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <h3>What each property type costs</h3>
          <div className="hint">Monthly median sale price by type, citywide</div>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={typeSeries} margin={{ top: 5, right: 6, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke="#8da2b5" tick={{ fontSize: 11 }} minTickGap={28} />
              <YAxis stroke="#8da2b5" tick={{ fontSize: 11 }} tickFormatter={(v) => money(v)} width={52} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => moneyFull(Number(v))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {Object.entries(TYPE_COLORS).map(([g, color]) => (
                <Line key={g} dataKey={g} name={GROUP_LABELS[g] ?? g} stroke={color}
                  strokeWidth={2} dot={false} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card insights-note" style={{ gridColumn: "1 / -1" }}>
          <h3>How to read these numbers</h3>
          <ul>
            <li><b>Medians can shift because of <i>what</i> sold, not just prices.</b> A new condo tower closing 50 units lifts a neighborhood's median $/ft² without any existing home gaining value. Cross-check the movers against the repeat-sales table, which tracks the same properties over time.</li>
            <li><b>Repeat-sales returns are price appreciation only</b> — they ignore renovation spend, carrying costs, taxes and fees. Pairs held under 2 years are excluded to keep flip renovations from reading as market growth.</li>
            <li><b>Recorded sales lag the market.</b> A closing reflects a deal struck ~2–3 months earlier; the freshest months are also the least complete, since deeds keep being recorded.</li>
            <li><b>$/ft² is sparse for co-ops and condos</b> (DOF often omits floor area for them), so $/ft²-based charts lean toward houses; the property-type chart uses median price instead.</li>
            <li>Source: NYC Dept. of Finance property sales via NYC Open Data. This is descriptive market data, not financial advice.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function MoversChart({ data, color }: { data: MomentumRow[]; color: string }) {
  const negative = data.length > 0 && data[0].ppsf_change < 0;
  return (
    <ResponsiveContainer width="100%" height={330}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 42, bottom: 0, left: 8 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" stroke="#8da2b5" tick={{ fontSize: 10.5 }} tickFormatter={(v) => `${v}%`} />
        <YAxis type="category" dataKey="name" stroke="#8da2b5" width={172}
          tick={{ fontSize: 10.5 }} interval={0} />
        <Tooltip contentStyle={TOOLTIP_STYLE}
          formatter={(v: number, _n, item) => {
            const p = item.payload as MomentumRow;
            return [`${v > 0 ? "+" : ""}${v}% (${moneyFull(p.prev_ppsf)} → ${moneyFull(p.cur_ppsf)}/ft², ${p.ppsf_n} sized sales)`, "YoY"];
          }} />
        <Bar dataKey="ppsf_change" fill={color} radius={[0, 3, 3, 0]}>
          <LabelList dataKey="ppsf_change" position={negative ? "insideLeft" : "right"}
            formatter={(v: number) => `${v > 0 ? "+" : ""}${v}%`}
            style={{ fill: "#e8eef4", fontSize: 10.5 }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function QuadrantTooltip({ active, payload }: { active?: boolean; payload?: { payload: MomentumRow }[] }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div style={{ ...TOOLTIP_STYLE, padding: "10px 12px", fontSize: 12.5 }}>
      <div style={{ fontWeight: 700, marginBottom: 2 }}>{r.name}</div>
      <div style={{ color: "#8da2b5", marginBottom: 6 }}>{r.borough}</div>
      <div>{moneyFull(r.cur_ppsf)}/ft² · median sale {money(r.cur_price)}</div>
      <div className={r.ppsf_change >= 0 ? "up" : "down"}>
        {r.ppsf_change >= 0 ? "▲" : "▼"} {Math.abs(r.ppsf_change)}% $/ft² YoY
      </div>
      <div style={{ color: "#8da2b5", marginTop: 4 }}>
        {num(r.cur_n)} sales last 12 mo ({r.volume_change != null ? `${r.volume_change > 0 ? "+" : ""}${r.volume_change}% vol` : "—"})
      </div>
    </div>
  );
}
