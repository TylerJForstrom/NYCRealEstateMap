-- Core schema: neighborhoods (NTA polygons), properties (tax lots / units),
-- sales (price history). All geometry in WGS84 (SRID 4326).

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE neighborhoods (
    id        serial PRIMARY KEY,
    nta_code  text UNIQUE NOT NULL,           -- e.g. 'BK0101'
    name      text NOT NULL,                  -- e.g. 'Greenpoint'
    borough   text NOT NULL,                  -- e.g. 'Brooklyn'
    geom      geometry(MultiPolygon, 4326) NOT NULL
);

CREATE INDEX neighborhoods_geom_idx ON neighborhoods USING GIST (geom);

CREATE TABLE properties (
    id                      bigserial PRIMARY KEY,
    bbl                     text UNIQUE,      -- borough-block-lot tax id; unit key for condos
    address                 text NOT NULL,
    apartment               text,
    zip_code                text,
    borough                 text NOT NULL,
    building_class          text,
    building_class_category text,
    residential_units       int,
    total_units             int,
    land_sqft               int,
    gross_sqft              int,              -- NULL when source reports 0/unknown
    year_built              int,
    neighborhood_id         int REFERENCES neighborhoods(id),
    geom                    geometry(Point, 4326),
    geocode_source          text,             -- 'source' (came geocoded) | 'pluto' | NULL
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX properties_geom_idx ON properties USING GIST (geom);
CREATE INDEX properties_neighborhood_idx ON properties (neighborhood_id);
CREATE INDEX properties_address_trgm_idx ON properties USING GIN (address gin_trgm_ops);
CREATE INDEX properties_category_idx ON properties (building_class_category);

CREATE TABLE sales (
    id              bigserial PRIMARY KEY,
    property_id     bigint NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    sale_price      numeric(14, 2) NOT NULL,
    sale_date       date NOT NULL,
    source          text NOT NULL,            -- 'annualized' | 'rolling'
    price_per_sqft  numeric(10, 2),           -- NULL when gross_sqft unknown
    is_arms_length  boolean NOT NULL DEFAULT true,   -- false: $0/$10 deed transfers etc.
    is_outlier      boolean NOT NULL DEFAULT false,  -- robust z-score flag, set post-ingest
    dedupe_key      text UNIQUE NOT NULL,     -- sha1(bbl|address|apt|date|price)
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sales_property_idx ON sales (property_id);
CREATE INDEX sales_date_idx ON sales (sale_date);
CREATE INDEX sales_price_idx ON sales (sale_price);
CREATE INDEX sales_clean_idx ON sales (sale_date) WHERE is_arms_length AND NOT is_outlier;

CREATE TABLE ingest_runs (
    id            serial PRIMARY KEY,
    source        text NOT NULL,
    started_at    timestamptz NOT NULL DEFAULT now(),
    finished_at   timestamptz,
    rows_fetched  int NOT NULL DEFAULT 0,
    rows_inserted int NOT NULL DEFAULT 0,
    rows_skipped  int NOT NULL DEFAULT 0,
    status        text NOT NULL DEFAULT 'running',  -- running | ok | failed
    detail        jsonb
);
