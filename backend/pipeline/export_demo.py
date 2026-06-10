"""Exports a static snapshot of the API into frontend/public/demo/ so the
frontend can run fully static (Netlify) behind the VITE_DEMO flag.

Run with the local API up:  python -m pipeline.export_demo

Simple endpoints are mirrored straight from the running API; the sales layer,
per-property details, and per-neighborhood series come from custom SQL so the
snapshot stays compact (top N most recent sales, arrays instead of objects).
"""
import json
import pathlib

import httpx
import psycopg

from app.config import settings

API = "http://localhost:8000"
OUT = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "public" / "demo"
SALES_CAP = 25_000


def save(name: str, payload) -> None:
    path = OUT / name
    if isinstance(payload, (dict, list)):
        text = json.dumps(payload, separators=(",", ":"))
    else:
        text = payload
    path.write_text(text, encoding="utf-8")
    print(f"  {name}: {len(text) / 1e6:.2f} MB")


def mirror(client: httpx.Client, url: str, name: str) -> None:
    resp = client.get(f"{API}{url}", timeout=300)
    resp.raise_for_status()
    save(name, resp.text)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    conn = psycopg.connect(settings.database_url)

    anchor = conn.execute("SELECT max(sale_date) FROM sales").fetchone()[0]
    since_12mo = (anchor.replace(year=anchor.year - 1)).isoformat()

    with httpx.Client() as client:
        mirror(client, "/api/meta", "meta.json")
        mirror(client, "/api/neighborhoods", "neighborhoods.json")
        mirror(client, "/api/neighborhoods/geojson", "neighborhoods_all.geojson")
        mirror(client, f"/api/neighborhoods/geojson?since={since_12mo}", "neighborhoods_12mo.geojson")
        mirror(client, "/api/trends?months=48", "trends_citywide.json")
        mirror(client, f"/api/distribution?since={since_12mo}", "distribution_citywide.json")
        mirror(client, "/api/insights/momentum", "insights_momentum.json")
        mirror(client, "/api/insights/repeat-sales", "insights_repeat.json")
        mirror(client, "/api/insights/seasonality", "insights_seasonality.json")
        mirror(client, "/api/insights/type-trends", "insights_type_trends.json")

    # --- sales layer: most recent clean sale per property, with the extra
    # props (borough/sqft/addr) the demo needs for client-side filtering ---
    row = conn.execute(
        """
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', coalesce(jsonb_agg(feature), '[]'::jsonb)
        )::text
        FROM (
            SELECT jsonb_build_object(
                'type', 'Feature',
                'geometry', ST_AsGeoJSON(p.geom, 6)::jsonb,
                'properties', jsonb_build_object(
                    'pid', p.id, 'price', s.sale_price, 'ppsf', s.price_per_sqft,
                    'date', s.sale_date, 'group', p.property_group,
                    'b', p.borough, 'sqft', p.gross_sqft, 'addr', p.address
                )
            ) AS feature
            FROM (
                SELECT DISTINCT ON (p2.id) p2.id AS pid, s2.id AS sid
                FROM sales s2 JOIN properties p2 ON p2.id = s2.property_id
                WHERE s2.is_arms_length AND NOT s2.is_outlier AND p2.geom IS NOT NULL
                ORDER BY p2.id, s2.sale_date DESC
            ) latest
            JOIN sales s ON s.id = latest.sid
            JOIN properties p ON p.id = latest.pid
            ORDER BY s.sale_date DESC
            LIMIT %(cap)s
        ) features
        """,
        {"cap": SALES_CAP},
    ).fetchone()
    save("sales.geojson", row[0])

    # --- compact per-property details for the exported pids ---
    # pid -> [addr, borough, zip, group, sqft, year, units, neighborhood,
    #         [[date, price, ppsf, arms, outlier], ...]]
    rows = conn.execute(
        """
        WITH pids AS (
            SELECT DISTINCT ON (p2.id) p2.id
            FROM sales s2 JOIN properties p2 ON p2.id = s2.property_id
            WHERE s2.is_arms_length AND NOT s2.is_outlier AND p2.geom IS NOT NULL
            ORDER BY p2.id, s2.sale_date DESC
        )
        SELECT p.id, p.address, p.borough, p.zip_code, p.property_group,
               p.gross_sqft, p.year_built, p.residential_units, n.name,
               (SELECT json_agg(json_build_array(
                    s.sale_date, s.sale_price, s.price_per_sqft,
                    s.is_arms_length::int, s.is_outlier::int) ORDER BY s.sale_date)
                FROM sales s WHERE s.property_id = p.id)
        FROM properties p
        JOIN pids ON pids.id = p.id
        LEFT JOIN neighborhoods n ON n.id = p.neighborhood_id
        WHERE p.id IN (
            SELECT (jsonb_array_elements((%(fc)s)::jsonb -> 'features')
                    -> 'properties' ->> 'pid')::bigint
        )
        """,
        {"fc": row[0]},
    ).fetchall()
    details = {
        str(r[0]): [r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9]]
        for r in rows
    }
    save("details.json", details)

    # --- per-neighborhood monthly trends (48 months) ---
    rows = conn.execute(
        """
        SELECT neighborhood_id, json_agg(json_build_object(
            'month', month, 'sales_count', sales_count,
            'median_price', median_price, 'avg_price', avg_price,
            'median_ppsf', median_ppsf, 'avg_ppsf', avg_ppsf) ORDER BY month)
        FROM neighborhood_monthly_stats
        WHERE month >= date_trunc('month', %(anchor)s::date) - interval '48 months'
        GROUP BY neighborhood_id
        """,
        {"anchor": anchor},
    ).fetchall()
    save("trends_by_nta.json", {str(r[0]): r[1] for r in rows})

    # --- per-neighborhood price histograms (last 12 months, 30 bins) ---
    dist = {}
    nta_ids = [r[0] for r in conn.execute(
        "SELECT DISTINCT neighborhood_id FROM neighborhood_monthly_stats"
    ).fetchall()]
    for nid in nta_ids:
        r = conn.execute(
            """
            WITH filtered AS (
                SELECT s.sale_price
                FROM sales s JOIN properties p ON p.id = s.property_id
                WHERE s.is_arms_length AND NOT s.is_outlier
                  AND p.neighborhood_id = %(nid)s AND s.sale_date >= %(since)s
            ),
            bounds AS (
                SELECT percentile_cont(0.01) WITHIN GROUP (ORDER BY sale_price) AS lo,
                       percentile_cont(0.99) WITHIN GROUP (ORDER BY sale_price) AS hi
                FROM filtered
            )
            SELECT json_build_object(
                'lo', (SELECT lo FROM bounds), 'hi', (SELECT hi FROM bounds),
                'bins', coalesce((
                    SELECT json_agg(json_build_object('bucket', bucket, 'count', cnt) ORDER BY bucket)
                    FROM (
                        SELECT width_bucket(sale_price, bounds.lo, bounds.hi + 1, 30) AS bucket,
                               count(*)::int AS cnt
                        FROM filtered, bounds
                        WHERE sale_price BETWEEN bounds.lo AND bounds.hi
                        GROUP BY 1
                    ) b
                ), '[]'::json)
            )
            """,
            {"nid": nid, "since": since_12mo},
        ).fetchone()
        if r and r[0] and r[0].get("lo") is not None:
            dist[str(nid)] = r[0]
    save("distribution_by_nta.json", dist)

    conn.close()
    print(f"demo snapshot exported to {OUT} (anchor {anchor})")


if __name__ == "__main__":
    main()
