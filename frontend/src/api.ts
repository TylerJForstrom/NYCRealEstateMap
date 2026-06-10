import { demoApi } from "./demoApi";
import type {
  Distribution, Filters, Meta, MomentumResponse, Neighborhood, PropertyDetail,
  RepeatSalesResponse, SearchHit, SeasonalityRow, TrendPoint, TypeTrendRow,
} from "./types";

/** Built with VITE_DEMO=1 (Netlify): serve the static snapshot instead of the API. */
export const IS_DEMO = Boolean(import.meta.env.VITE_DEMO);

function filterParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.min_price != null) p.set("min_price", String(f.min_price));
  if (f.max_price != null) p.set("max_price", String(f.max_price));
  if (f.min_sqft != null) p.set("min_sqft", String(f.min_sqft));
  if (f.max_sqft != null) p.set("max_sqft", String(f.max_sqft));
  if (f.boroughs.length) p.set("boroughs", f.boroughs.join(","));
  if (f.groups.length) p.set("groups", f.groups.join(","));
  if (f.since) p.set("since", f.since);
  if (f.until) p.set("until", f.until);
  return p;
}

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const resp = await fetch(url, { signal });
  if (!resp.ok) throw new Error(`${url} -> ${resp.status}`);
  return resp.json();
}

const liveApi = {
  salesGeojson(f: Filters, limit: number, signal?: AbortSignal): Promise<GeoJSON.FeatureCollection> {
    const p = filterParams(f);
    p.set("limit", String(limit));
    return get(`/api/sales/geojson?${p}`, signal);
  },
  neighborhoodsGeojson(since?: string): Promise<GeoJSON.FeatureCollection> {
    const p = new URLSearchParams();
    if (since) p.set("since", since);
    return get(`/api/neighborhoods/geojson?${p}`);
  },
  neighborhoods(): Promise<Neighborhood[]> {
    return get("/api/neighborhoods");
  },
  property(id: number): Promise<PropertyDetail> {
    return get(`/api/properties/${id}`);
  },
  trends(neighborhoodId?: number, months = 48): Promise<TrendPoint[]> {
    const p = new URLSearchParams({ months: String(months) });
    if (neighborhoodId != null) p.set("neighborhood_id", String(neighborhoodId));
    return get(`/api/trends?${p}`);
  },
  distribution(f: Filters, bins = 30): Promise<Distribution> {
    const p = filterParams(f);
    p.set("bins", String(bins));
    return get(`/api/distribution?${p}`);
  },
  distributionFor(neighborhoodId?: number, since?: string): Promise<Distribution> {
    const p = new URLSearchParams({ bins: "30" });
    if (neighborhoodId != null) p.set("neighborhood_id", String(neighborhoodId));
    if (since) p.set("since", since);
    return get(`/api/distribution?${p}`);
  },
  meta(): Promise<Meta> {
    return get("/api/meta");
  },
  search(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
    return get(`/api/search?q=${encodeURIComponent(q)}`, signal);
  },
  momentum(): Promise<MomentumResponse> {
    return get("/api/insights/momentum");
  },
  repeatSales(): Promise<RepeatSalesResponse> {
    return get("/api/insights/repeat-sales");
  },
  seasonality(): Promise<SeasonalityRow[]> {
    return get("/api/insights/seasonality");
  },
  typeTrends(): Promise<TypeTrendRow[]> {
    return get("/api/insights/type-trends");
  },
};

export const api: typeof liveApi = IS_DEMO ? demoApi : liveApi;
