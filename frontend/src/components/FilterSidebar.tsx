import type { Filters, Meta } from "../types";
import { GROUP_LABELS } from "../types";
import { num } from "../format";

interface Props {
  filters: Filters;
  onChange: (f: Filters) => void;
  meta: Meta | null;
  resultCount: number | null;
  capped: boolean;
}

const BOROUGHS = ["Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island"];
const GROUPS = ["one_family", "two_family", "three_family", "condo", "coop", "rental", "commercial"];

export default function FilterSidebar({ filters, onChange, meta, resultCount, capped }: Props) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });

  const toggle = (key: "boroughs" | "groups", value: string) => {
    const cur = filters[key];
    set({ [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] });
  };

  const numInput = (value: number | undefined, onVal: (n: number | undefined) => void, placeholder: string) => (
    <input
      type="number"
      min={0}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(e) => onVal(e.target.value === "" ? undefined : Number(e.target.value))}
    />
  );

  return (
    <aside className="sidebar">
      <h3>Sale price</h3>
      <div className="range-row">
        {numInput(filters.min_price, (n) => set({ min_price: n }), "Min $")}
        <span>–</span>
        {numInput(filters.max_price, (n) => set({ max_price: n }), "Max $")}
      </div>

      <h3>Borough</h3>
      <div className="chips">
        {BOROUGHS.map((b) => (
          <div key={b} className={`chip ${filters.boroughs.includes(b) ? "on" : ""}`} onClick={() => toggle("boroughs", b)}>
            {b}
          </div>
        ))}
      </div>

      <h3>Property type</h3>
      <div className="chips">
        {GROUPS.map((g) => (
          <div key={g} className={`chip ${filters.groups.includes(g) ? "on" : ""}`} onClick={() => toggle("groups", g)}>
            {GROUP_LABELS[g] ?? g}
          </div>
        ))}
      </div>

      <h3>Size (gross ft²)</h3>
      <div className="range-row">
        {numInput(filters.min_sqft, (n) => set({ min_sqft: n }), "Min")}
        <span>–</span>
        {numInput(filters.max_sqft, (n) => set({ max_sqft: n }), "Max")}
      </div>

      <h3>Sold between</h3>
      <div className="range-row">
        <input type="date" value={filters.since ?? ""} min={meta?.min_date ?? undefined}
          onChange={(e) => set({ since: e.target.value || undefined })} />
        <span>–</span>
        <input type="date" value={filters.until ?? ""} max={meta?.max_date ?? undefined}
          onChange={(e) => set({ until: e.target.value || undefined })} />
      </div>

      <div className="result-count">
        {resultCount == null ? "Loading…" : (
          <>
            <b>{num(resultCount)}</b> properties on map
            {capped && <> (showing most recent — zoom or filter for more detail)</>}
            <br />arm's-length sales only; outliers excluded
          </>
        )}
      </div>
      <button className="reset-btn" onClick={() => onChange({ boroughs: [], groups: [] })}>
        Reset filters
      </button>
    </aside>
  );
}
