/* Static-demo implementation of the API: serves a pre-exported snapshot from
 * /demo/*.json (see backend/pipeline/export_demo.py) and does filtering
 * client-side. Active when the app is built with VITE_DEMO=1 (Netlify). */
import type {
  Distribution, Filters, Meta, MomentumResponse, Neighborhood, PropertyDetail,
  RepeatSalesResponse, SearchHit, SeasonalityRow, TrendPoint, TypeTrendRow,
} from "./types";

type DemoSaleEvent = [string, number, number | null, number, number];
type DemoDetail = [
  string, string, string | null, string | null, number | null,
  number | null, number | null, string | null, DemoSaleEvent[],
];

const cache = new Map<string, Promise<unknown>>();

function load<T>(file: string): Promise<T> {
  if (!cache.has(file)) {
    cache.set(file, fetch(`/demo/${file}`).then((r) => {
      if (!r.ok) throw new Error(`demo data missing: ${file}`);
      return r.json();
    }));
  }
  return cache.get(file) as Promise<T>;
}

interface SaleProps {
  pid: number;
  price: number;
  ppsf: number | null;
  date: string;
  group: string | null;
  b: string;
  sqft: number | null;
  addr: string;
}

function matches(p: SaleProps, f: Filters): boolean {
  if (f.min_price != null && p.price < f.min_price) return false;
  if (f.max_price != null && p.price > f.max_price) return false;
  if (f.min_sqft != null && (p.sqft == null || p.sqft < f.min_sqft)) return false;
  if (f.max_sqft != null && (p.sqft == null || p.sqft > f.max_sqft)) return false;
  if (f.boroughs.length && !f.boroughs.includes(p.b)) return false;
  if (f.groups.length && (p.group == null || !f.groups.includes(p.group))) return false;
  if (f.since && p.date < f.since) return false;
  if (f.until && p.date > f.until) return false;
  return true;
}

export const demoApi = {
  async salesGeojson(f: Filters, limit: number): Promise<GeoJSON.FeatureCollection> {
    const fc = await load<GeoJSON.FeatureCollection>("sales.geojson");
    const features = fc.features
      .filter((ft) => matches(ft.properties as unknown as SaleProps, f))
      .slice(0, limit);
    return { type: "FeatureCollection", features };
  },

  neighborhoodsGeojson(since?: string): Promise<GeoJSON.FeatureCollection> {
    return load(since ? "neighborhoods_12mo.geojson" : "neighborhoods_all.geojson");
  },

  neighborhoods(): Promise<Neighborhood[]> {
    return load("neighborhoods.json");
  },

  async property(id: number): Promise<PropertyDetail> {
    const details = await load<Record<string, DemoDetail>>("details.json");
    const d = details[String(id)];
    if (!d) throw new Error("not in demo snapshot");
    const [addr, borough, zip, group, sqft, year, units, nbhd, sales] = d;
    return {
      id,
      bbl: null,
      address: addr,
      apartment: null,
      zip_code: zip,
      borough,
      building_class: null,
      building_class_category: null,
      property_group: group,
      residential_units: units,
      total_units: null,
      land_sqft: null,
      gross_sqft: sqft,
      year_built: year,
      neighborhood: nbhd,
      neighborhood_id: null,
      lng: null,
      lat: null,
      sales: (sales ?? []).map(([date, price, ppsf, arms, outlier]) => ({
        date, price, ppsf,
        arms_length: arms === 1,
        outlier: outlier === 1,
        source: "snapshot",
      })),
    };
  },

  async trends(neighborhoodId?: number): Promise<TrendPoint[]> {
    if (neighborhoodId == null) return load("trends_citywide.json");
    const byNta = await load<Record<string, TrendPoint[]>>("trends_by_nta.json");
    return byNta[String(neighborhoodId)] ?? [];
  },

  distribution(_f: Filters): Promise<Distribution> {
    return load("distribution_citywide.json");
  },

  async distributionFor(neighborhoodId?: number): Promise<Distribution> {
    if (neighborhoodId == null) return load("distribution_citywide.json");
    const byNta = await load<Record<string, Distribution>>("distribution_by_nta.json");
    return byNta[String(neighborhoodId)] ?? { lo: 0, hi: 0, bins: [] };
  },

  meta(): Promise<Meta> {
    return load("meta.json");
  },

  async search(q: string): Promise<SearchHit[]> {
    const fc = await load<GeoJSON.FeatureCollection>("sales.geojson");
    const needle = q.toUpperCase();
    const hits: SearchHit[] = [];
    for (const ft of fc.features) {
      const p = ft.properties as unknown as SaleProps;
      if (p.addr && p.addr.includes(needle)) {
        const [lng, lat] = (ft.geometry as GeoJSON.Point).coordinates;
        hits.push({ pid: p.pid, address: p.addr, borough: p.b, zip_code: null, lng, lat });
        if (hits.length >= 10) break;
      }
    }
    return hits;
  },

  momentum(): Promise<MomentumResponse> {
    return load("insights_momentum.json");
  },
  repeatSales(): Promise<RepeatSalesResponse> {
    return load("insights_repeat.json");
  },
  seasonality(): Promise<SeasonalityRow[]> {
    return load("insights_seasonality.json");
  },
  typeTrends(): Promise<TypeTrendRow[]> {
    return load("insights_type_trends.json");
  },
};
