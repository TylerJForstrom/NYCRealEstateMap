import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import DetailPanel from "../components/DetailPanel";
import FilterSidebar from "../components/FilterSidebar";
import MapView, { LayerMode, PPSF_STOPS, PRICE_STOPS } from "../components/MapView";
import SearchBox from "../components/SearchBox";
import { money } from "../format";
import type { Filters, Meta, SearchHit } from "../types";

const MAP_LIMIT = 40_000;

export default function MapPage() {
  const [filters, setFilters] = useState<Filters>({ boroughs: [], groups: [] });
  const [sales, setSales] = useState<GeoJSON.FeatureCollection | null>(null);
  const [ntas, setNtas] = useState<GeoJSON.FeatureCollection | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [mode, setMode] = useState<LayerMode>("points");
  const [selected, setSelected] = useState<number | null>(null);
  const [flyTo, setFlyTo] = useState<{ lng: number; lat: number; pid: number; ts: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    api.meta().then(setMeta).catch(() => {});
    api.neighborhoodsGeojson().then(setNtas).catch(() => {});
  }, []);

  // refetch sale points when filters change (debounced; cancels stale requests)
  useEffect(() => {
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setLoading(true);
    const t = setTimeout(() => {
      api.salesGeojson(filters, MAP_LIMIT, ctl.signal)
        .then((fc) => { setSales(fc); setLoading(false); })
        .catch((e) => { if (e.name !== "AbortError") setLoading(false); });
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [filters]);

  const count = sales?.features.length ?? null;

  const legend = useMemo(() => {
    if (mode === "choropleth") {
      return { title: "Median $/ft² (filtered sales)", stops: PPSF_STOPS.map(([v, c]) => [money(v) + "/ft²", c] as const) };
    }
    if (mode === "points") {
      return { title: "Last sale price", stops: PRICE_STOPS.map(([v, c]) => [money(v), c] as const) };
    }
    return { title: "Price density", stops: [["low", "#2d6f8e"], ["", "#41a3a3"], ["", "#ffd166"], ["high", "#ff4d5e"]] as const };
  }, [mode]);

  const onPickSearch = (hit: SearchHit) => {
    if (hit.lng != null && hit.lat != null) {
      setFlyTo({ lng: hit.lng, lat: hit.lat, pid: hit.pid, ts: Date.now() });
    } else {
      setSelected(hit.pid);
    }
  };

  return (
    <div className="map-layout">
      <FilterSidebar
        filters={filters}
        onChange={setFilters}
        meta={meta}
        resultCount={count}
        capped={count != null && count >= MAP_LIMIT}
      />
      <div className="map-container">
        <MapView sales={sales} ntas={ntas} mode={mode} onSelectProperty={setSelected} flyTo={flyTo} />

        <div style={{ position: "absolute", top: 12, left: selected ? 356 : 12, zIndex: 20, transition: "left .15s" }}>
          <SearchBox onPick={onPickSearch} />
        </div>

        <div className="layer-toggle">
          {(["points", "heat", "choropleth"] as LayerMode[]).map((m) => (
            <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
              {m === "points" ? "Sales" : m === "heat" ? "Heatmap" : "Neighborhoods"}
            </button>
          ))}
        </div>

        <div className="legend">
          <div className="title">{legend.title}</div>
          {legend.stops.map(([label, color], i) => (
            <div className="row" key={i}>
              <div className="swatch" style={{ background: color }} />
              <div>{label}</div>
            </div>
          ))}
        </div>

        {loading && <div className="map-loading">Loading sales…</div>}
        {selected != null && <DetailPanel propertyId={selected} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}
