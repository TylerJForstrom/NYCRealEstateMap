import { useEffect, useState } from "react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import { money, moneyFull, num } from "../format";
import type { PropertyDetail } from "../types";
import { GROUP_LABELS } from "../types";

interface Props {
  propertyId: number;
  onClose: () => void;
}

export default function DetailPanel({ propertyId, onClose }: Props) {
  const [detail, setDetail] = useState<PropertyDetail | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    setDetail(null);
    setError(false);
    api.property(propertyId).then(setDetail).catch(() => setError(true));
  }, [propertyId]);

  if (error) return null;

  const marketSales = detail?.sales.filter((s) => s.arms_length) ?? [];
  const lastSale = marketSales.length ? marketSales[marketSales.length - 1] : null;

  return (
    <div className="detail-panel">
      <button className="close" onClick={onClose}>✕</button>
      {!detail ? (
        <div className="sub">Loading…</div>
      ) : (
        <>
          <h2>{detail.address}</h2>
          <div className="sub">
            {detail.neighborhood ?? "—"} · {detail.borough}
            {detail.zip_code ? ` · ${detail.zip_code}` : ""}
            {detail.bbl && !detail.bbl.startsWith("ADDR:") ? ` · BBL ${detail.bbl}` : ""}
          </div>

          <div className="fact-grid">
            <div className="fact"><div className="k">Last sale</div>
              <div className="v">{lastSale ? money(lastSale.price) : "—"}</div></div>
            <div className="fact"><div className="k">$ / ft²</div>
              <div className="v">{lastSale?.ppsf ? money(lastSale.ppsf) : "—"}</div></div>
            <div className="fact"><div className="k">Type</div>
              <div className="v">{detail.property_group ? (GROUP_LABELS[detail.property_group] ?? detail.property_group) : "—"}</div></div>
            <div className="fact"><div className="k">Gross ft²</div>
              <div className="v">{num(detail.gross_sqft)}</div></div>
            <div className="fact"><div className="k">Year built</div>
              <div className="v">{detail.year_built ?? "—"}</div></div>
            <div className="fact"><div className="k">Res. units</div>
              <div className="v">{num(detail.residential_units)}</div></div>
          </div>

          {marketSales.length > 1 && (
            <ResponsiveContainer width="100%" height={120}>
              <LineChart data={marketSales} margin={{ top: 6, right: 6, bottom: 0, left: 6 }}>
                <XAxis dataKey="date" hide />
                <YAxis hide domain={["auto", "auto"]} />
                <Tooltip
                  formatter={(v) => moneyFull(Number(v))}
                  contentStyle={{ background: "#171e26", border: "1px solid #2a3642", borderRadius: 8 }}
                />
                <Line type="monotone" dataKey="price" stroke="#4fc3f7" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          )}

          <table className="sale-history">
            <thead>
              <tr><th>Date</th><th>Price</th><th>$/ft²</th><th></th></tr>
            </thead>
            <tbody>
              {[...detail.sales].reverse().map((s, i) => (
                <tr key={i}>
                  <td>{s.date}</td>
                  <td>{moneyFull(s.price)}</td>
                  <td>{s.ppsf ? money(s.ppsf) : "—"}</td>
                  <td className="flag">
                    {!s.arms_length ? "transfer" : s.outlier ? "outlier" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {detail.building_class_category && (
            <p className="sub" style={{ marginTop: 10 }}>{detail.building_class_category}</p>
          )}
        </>
      )}
    </div>
  );
}
