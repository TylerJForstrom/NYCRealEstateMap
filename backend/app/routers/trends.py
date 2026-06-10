"""Dashboard endpoints: monthly trend series, price distribution, and filter
metadata. Neighborhood series come from the materialized view; citywide series
aggregate live (index-backed, ~hundreds of ms on full data)."""
from fastapi import APIRouter, Depends, Query, Response

from ..db import fetch_one
from ..filters import SaleFilters
from .sales import sale_filters

router = APIRouter(prefix="/api", tags=["trends"])


@router.get("/trends")
def trends(neighborhood_id: int | None = None, months: int = Query(36, le=240)):
    if neighborhood_id is not None:
        row = fetch_one(
            """
            SELECT coalesce(jsonb_agg(r ORDER BY r->>'month'), '[]'::jsonb)::text
            FROM (
                SELECT jsonb_build_object(
                    'month', month,
                    'sales_count', sales_count,
                    'median_price', median_price,
                    'avg_price', avg_price,
                    'median_ppsf', median_ppsf,
                    'avg_ppsf', avg_ppsf
                ) AS r
                FROM neighborhood_monthly_stats
                WHERE neighborhood_id = %(nid)s
                  AND month >= date_trunc('month', now())::date - (%(months)s || ' months')::interval
            ) rows
            """,
            {"nid": neighborhood_id, "months": months},
        )
    else:
        row = fetch_one(
            """
            SELECT coalesce(jsonb_agg(r ORDER BY r->>'month'), '[]'::jsonb)::text
            FROM (
                SELECT jsonb_build_object(
                    'month', date_trunc('month', s.sale_date)::date,
                    'sales_count', count(*)::int,
                    'median_price', (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price))::numeric(14,2),
                    'avg_price', avg(s.sale_price)::numeric(14,2),
                    'median_ppsf', (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft)
                        FILTER (WHERE s.price_per_sqft IS NOT NULL))::numeric(10,2),
                    'avg_ppsf', (avg(s.price_per_sqft)
                        FILTER (WHERE s.price_per_sqft IS NOT NULL))::numeric(10,2)
                ) AS r
                FROM sales s
                WHERE s.is_arms_length AND NOT s.is_outlier
                  AND s.sale_date >= date_trunc('month', now())::date - (%(months)s || ' months')::interval
                GROUP BY date_trunc('month', s.sale_date)
            ) rows
            """,
            {"months": months},
        )
    return Response(content=row[0], media_type="application/json")


@router.get("/distribution")
def price_distribution(
    bins: int = Query(30, ge=5, le=100),
    filters: SaleFilters = Depends(sale_filters),
):
    """Histogram of sale prices. Bucket bounds span p01..p99 of the filtered
    set so a single penthouse doesn't flatten the chart."""
    where, params = filters.build()
    params["bins"] = bins
    row = fetch_one(
        f"""
        WITH filtered AS (
            SELECT s.sale_price
            FROM sales s JOIN properties p ON p.id = s.property_id
            WHERE {where}
        ),
        bounds AS (
            SELECT percentile_cont(0.01) WITHIN GROUP (ORDER BY sale_price) AS lo,
                   percentile_cont(0.99) WITHIN GROUP (ORDER BY sale_price) AS hi
            FROM filtered
        )
        SELECT jsonb_build_object(
            'lo', (SELECT lo FROM bounds),
            'hi', (SELECT hi FROM bounds),
            'bins', coalesce((
                SELECT jsonb_agg(jsonb_build_object('bucket', bucket, 'count', cnt) ORDER BY bucket)
                FROM (
                    SELECT width_bucket(sale_price, bounds.lo, bounds.hi + 1, %(bins)s) AS bucket,
                           count(*)::int AS cnt
                    FROM filtered, bounds
                    WHERE sale_price BETWEEN bounds.lo AND bounds.hi
                    GROUP BY 1
                ) b
            ), '[]'::jsonb)
        )::text
        """,
        params,
    )
    return Response(content=row[0], media_type="application/json")


@router.get("/meta")
def meta():
    """Filter metadata + dataset freshness for the UI."""
    row = fetch_one(
        """
        SELECT jsonb_build_object(
            'boroughs', (SELECT coalesce(jsonb_agg(DISTINCT borough), '[]'::jsonb) FROM properties WHERE borough IS NOT NULL),
            'groups', (SELECT coalesce(jsonb_agg(DISTINCT property_group), '[]'::jsonb) FROM properties WHERE property_group IS NOT NULL),
            'min_date', (SELECT min(sale_date) FROM sales),
            'max_date', (SELECT max(sale_date) FROM sales),
            'sales_count', (SELECT count(*) FROM sales),
            'clean_sales_count', (SELECT count(*) FROM sales WHERE is_arms_length AND NOT is_outlier),
            'properties_count', (SELECT count(*) FROM properties),
            'last_ingest', (
                SELECT jsonb_build_object('source', source, 'finished_at', finished_at, 'status', status)
                FROM ingest_runs ORDER BY id DESC LIMIT 1
            )
        )::text
        """
    )
    return Response(content=row[0], media_type="application/json")
