export interface Filters {
  min_price?: number;
  max_price?: number;
  min_sqft?: number;
  max_sqft?: number;
  boroughs: string[];
  groups: string[];
  since?: string;
  until?: string;
}

export interface SaleEvent {
  price: number;
  date: string;
  ppsf: number | null;
  arms_length: boolean;
  outlier: boolean;
  source: string;
}

export interface PropertyDetail {
  id: number;
  bbl: string | null;
  address: string;
  apartment: string | null;
  zip_code: string | null;
  borough: string;
  building_class: string | null;
  building_class_category: string | null;
  property_group: string | null;
  residential_units: number | null;
  total_units: number | null;
  land_sqft: number | null;
  gross_sqft: number | null;
  year_built: number | null;
  neighborhood: string | null;
  neighborhood_id: number | null;
  lng: number | null;
  lat: number | null;
  sales: SaleEvent[];
}

export interface Neighborhood {
  id: number;
  nta_code: string;
  name: string;
  borough: string;
  sales_count: number;
}

export interface TrendPoint {
  month: string;
  sales_count: number;
  median_price: number | null;
  avg_price: number | null;
  median_ppsf: number | null;
  avg_ppsf: number | null;
}

export interface Distribution {
  lo: number;
  hi: number;
  bins: { bucket: number; count: number }[];
}

export interface Meta {
  boroughs: string[];
  groups: string[];
  min_date: string | null;
  max_date: string | null;
  sales_count: number;
  clean_sales_count: number;
  properties_count: number;
  last_ingest: { source: string; finished_at: string; status: string } | null;
}

export interface SearchHit {
  pid: number;
  address: string;
  borough: string;
  zip_code: string | null;
  lng: number;
  lat: number;
}

export interface MomentumRow {
  id: number;
  name: string;
  borough: string;
  cur_ppsf: number;
  prev_ppsf: number;
  ppsf_change: number;
  cur_price: number;
  price_change: number | null;
  cur_n: number;
  prev_n: number;
  ppsf_n: number;
  volume_change: number | null;
}

export interface MomentumResponse {
  anchor: string;
  rows: MomentumRow[];
}

export interface RepeatSalesResponse {
  citywide: { pairs: number; annualized: number };
  boroughs: { borough: string; pairs: number; annualized: number }[];
  neighborhoods: { id: number; name: string; borough: string; pairs: number; annualized: number }[];
}

export interface SeasonalityRow {
  month: number;
  avg_sales: number;
  median_ppsf: number;
}

export interface TypeTrendRow {
  month: string;
  group: string;
  median_price: number;
  n: number;
}

export const GROUP_LABELS: Record<string, string> = {
  one_family: "1-family",
  two_family: "2-family",
  three_family: "3-family",
  condo: "Condo",
  coop: "Co-op",
  rental: "Rental bldg",
  vacant_land: "Vacant land",
  commercial: "Commercial",
  other: "Other",
};
