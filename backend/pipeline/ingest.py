"""Ingest engine: NTA boundaries and DOF sales into PostGIS.

Sales flow, per page of 50k rows:
  normalize (quality.py) -> COPY into UNLOGGED staging -> set-based upserts
  (properties keyed on BBL, sales keyed on dedupe hash)

After all pages: spatial neighborhood assignment (ST_Contains), outlier pass,
materialized-view refresh. Re-running is idempotent — dedupe keys and BBL
conflicts make repeats no-ops.
"""
import json
from datetime import date, timedelta

import psycopg

from app.config import settings

from . import pluto, socrata
from .quality import OUTLIER_SQL, PPSF_GUARD_SQL, normalize_sale

STAGING_COLS = [
    "bbl", "address", "apartment", "zip_code", "borough", "building_class",
    "building_class_category", "property_group", "residential_units", "total_units",
    "land_sqft", "gross_sqft", "year_built", "lat", "lng", "geocode_source",
    "sale_price", "sale_date", "source", "price_per_sqft", "is_arms_length", "dedupe_key",
]

CREATE_STAGING = """
CREATE TEMP TABLE staging_sales (
    bbl text, address text, apartment text, zip_code text, borough text,
    building_class text, building_class_category text, property_group text,
    residential_units int, total_units int, land_sqft int, gross_sqft int,
    year_built int, lat double precision, lng double precision, geocode_source text,
    sale_price numeric(14,2), sale_date date, source text,
    price_per_sqft numeric(10,2), is_arms_length boolean, dedupe_key text
) ON COMMIT DROP
"""

UPSERT_PROPERTIES = """
INSERT INTO properties (
    bbl, address, apartment, zip_code, borough, building_class,
    building_class_category, property_group, residential_units, total_units,
    land_sqft, gross_sqft, year_built, geom, geocode_source
)
SELECT DISTINCT ON (bbl)
    bbl, address, apartment, zip_code, borough, building_class,
    building_class_category, property_group, residential_units, total_units,
    land_sqft, gross_sqft, year_built,
    CASE WHEN lat IS NOT NULL THEN ST_SetSRID(ST_MakePoint(lng, lat), 4326) END,
    geocode_source
FROM staging_sales
ORDER BY bbl, sale_date DESC
ON CONFLICT (bbl) DO UPDATE SET
    address = EXCLUDED.address,
    apartment = coalesce(EXCLUDED.apartment, properties.apartment),
    zip_code = coalesce(EXCLUDED.zip_code, properties.zip_code),
    building_class = coalesce(EXCLUDED.building_class, properties.building_class),
    building_class_category = coalesce(EXCLUDED.building_class_category, properties.building_class_category),
    property_group = coalesce(EXCLUDED.property_group, properties.property_group),
    residential_units = coalesce(EXCLUDED.residential_units, properties.residential_units),
    total_units = coalesce(EXCLUDED.total_units, properties.total_units),
    land_sqft = coalesce(EXCLUDED.land_sqft, properties.land_sqft),
    gross_sqft = coalesce(EXCLUDED.gross_sqft, properties.gross_sqft),
    year_built = coalesce(EXCLUDED.year_built, properties.year_built),
    geom = coalesce(EXCLUDED.geom, properties.geom),
    geocode_source = coalesce(EXCLUDED.geocode_source, properties.geocode_source),
    updated_at = now()
"""

INSERT_SALES = """
INSERT INTO sales (
    property_id, sale_price, sale_date, source, price_per_sqft,
    is_arms_length, dedupe_key
)
SELECT p.id, st.sale_price, st.sale_date, st.source, st.price_per_sqft,
       st.is_arms_length, st.dedupe_key
FROM staging_sales st
JOIN properties p ON p.bbl = st.bbl
ON CONFLICT (dedupe_key) DO NOTHING
"""

ASSIGN_NEIGHBORHOODS = """
UPDATE properties p
SET neighborhood_id = n.id
FROM neighborhoods n
WHERE p.neighborhood_id IS NULL
  AND p.geom IS NOT NULL
  AND ST_Contains(n.geom, p.geom)
"""


def connect() -> psycopg.Connection:
    return psycopg.connect(settings.database_url)


def ingest_neighborhoods() -> int:
    fc = socrata.fetch_geojson(socrata.NTA_2020, limit=1000)
    features = fc.get("features", [])
    with connect() as conn:
        for f in features:
            props, geom = f["properties"], f["geometry"]
            conn.execute(
                """
                INSERT INTO neighborhoods (nta_code, name, borough, geom)
                VALUES (%(code)s, %(name)s, %(borough)s,
                        ST_Multi(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326))))
                ON CONFLICT (nta_code) DO UPDATE SET
                    name = EXCLUDED.name, borough = EXCLUDED.borough, geom = EXCLUDED.geom
                """,
                {
                    "code": props["nta2020"],
                    "name": props["ntaname"],
                    "borough": props["boroname"],
                    "geom": json.dumps(geom),
                },
            )
        conn.commit()
    print(f"neighborhoods: upserted {len(features)} NTAs")
    return len(features)


def _copy_and_upsert(conn: psycopg.Connection, records: list[dict]) -> tuple[int, int]:
    with conn.cursor() as cur:
        cur.execute(CREATE_STAGING)
        with cur.copy(f"COPY staging_sales ({', '.join(STAGING_COLS)}) FROM STDIN") as copy:
            for r in records:
                copy.write_row([r[c] for c in STAGING_COLS])
        cur.execute(UPSERT_PROPERTIES)
        cur.execute(INSERT_SALES)
        inserted = cur.rowcount
    conn.commit()
    return len(records), inserted


def ingest_sales(source: str, since: str, pluto_lookup: dict | None = None) -> dict:
    """source: 'annualized' | 'rolling'. since: ISO date string."""
    dataset = socrata.ANNUALIZED_SALES if source == "annualized" else socrata.ROLLING_SALES
    where = f"sale_date >= '{since}T00:00:00'"

    fetched = inserted = skipped = 0
    with connect() as conn:
        run_id = conn.execute(
            "INSERT INTO ingest_runs (source) VALUES (%s) RETURNING id", (source,)
        ).fetchone()[0]
        conn.commit()
        try:
            for page in socrata.fetch_pages(dataset, where=where):
                records = []
                for raw in page:
                    rec = normalize_sale(raw, source)
                    if rec is None:
                        skipped += 1
                        continue
                    if rec["lat"] is None and pluto_lookup is not None:
                        coords = pluto_lookup.get(rec["bbl"])
                        if coords:
                            rec["lat"], rec["lng"] = coords
                            rec["geocode_source"] = "pluto"
                    records.append(rec)
                fetched += len(page)
                _, ins = _copy_and_upsert(conn, records)
                inserted += ins
                print(f"  {source}: fetched={fetched} inserted={inserted} skipped={skipped}", flush=True)
            conn.execute(
                "UPDATE ingest_runs SET finished_at = now(), status = 'ok', "
                "rows_fetched = %s, rows_inserted = %s, rows_skipped = %s WHERE id = %s",
                (fetched, inserted, skipped, run_id),
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            conn.execute(
                "UPDATE ingest_runs SET finished_at = now(), status = 'failed', "
                "detail = %s WHERE id = %s",
                (json.dumps({"error": str(exc)[:2000]}), run_id),
            )
            conn.commit()
            raise
    return {"fetched": fetched, "inserted": inserted, "skipped": skipped}


def post_ingest_quality(z_threshold: float = 6.0) -> None:
    """Neighborhood assignment, outlier flags, stats refresh."""
    with connect() as conn:
        cur = conn.execute(ASSIGN_NEIGHBORHOODS)
        print(f"quality: assigned neighborhoods to {cur.rowcount} properties", flush=True)
        conn.commit()
        # Refresh planner stats before the outlier pass: right after a bulk
        # load the stats can claim neighborhood_id is all-NULL, which bait the
        # planner into a quadratic nested-loop plan for OUTLIER_SQL.
        conn.execute("ANALYZE properties")
        conn.execute("ANALYZE sales")
        conn.commit()
        cur = conn.execute(OUTLIER_SQL, {"z": z_threshold})
        print(f"quality: outlier flags changed on {cur.rowcount} sales", flush=True)
        cur = conn.execute(PPSF_GUARD_SQL)
        print(f"quality: ppsf guard flagged {cur.rowcount} sales", flush=True)
        conn.commit()

        populated = conn.execute(
            "SELECT ispopulated FROM pg_matviews WHERE matviewname = 'neighborhood_monthly_stats'"
        ).fetchone()
        if populated and populated[0]:
            conn.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY neighborhood_monthly_stats")
        else:
            conn.execute("REFRESH MATERIALIZED VIEW neighborhood_monthly_stats")
        conn.commit()
        print("quality: refreshed neighborhood_monthly_stats")


def incremental_since() -> str:
    """For daily runs: refetch a 90-day tail — DOF revises recent records, and
    dedupe keys make overlap free."""
    with connect() as conn:
        row = conn.execute("SELECT max(sale_date) FROM sales").fetchone()
    if row and row[0]:
        return (row[0] - timedelta(days=90)).isoformat()
    return (date.today() - timedelta(days=365)).isoformat()
