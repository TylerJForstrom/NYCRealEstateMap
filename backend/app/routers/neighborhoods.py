"""Neighborhood (NTA) polygons with aggregated stats — drives the choropleth
layer and the dashboard's neighborhood selector.

Stats are computed in a single pass over the filtered sales (GROUP BY
neighborhood) and joined back to polygons — one scan instead of 262
correlated subqueries.
"""
from fastapi import APIRouter, Depends, Response

from ..db import fetch_one
from ..filters import SaleFilters
from .sales import sale_filters

router = APIRouter(prefix="/api", tags=["neighborhoods"])


@router.get("/neighborhoods/geojson")
def neighborhoods_geojson(filters: SaleFilters = Depends(sale_filters)):
    """Simplified NTA polygons with stats over the filtered sale set.
    Geometry simplification keeps the payload ~1MB instead of ~20MB."""
    where, params = filters.build()
    row = fetch_one(
        f"""
        WITH stats AS (
            SELECT p.neighborhood_id,
                   count(*)::int AS sales_count,
                   (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price))::numeric(14,2) AS median_price,
                   (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft)
                       FILTER (WHERE s.price_per_sqft IS NOT NULL))::numeric(10,2) AS median_ppsf
            FROM sales s
            JOIN properties p ON p.id = s.property_id
            WHERE p.neighborhood_id IS NOT NULL AND {where}
            GROUP BY p.neighborhood_id
        )
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', coalesce(jsonb_agg(feature), '[]'::jsonb)
        )::text
        FROM (
            SELECT jsonb_build_object(
                'type', 'Feature',
                'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(n.geom, 0.0003), 5)::jsonb,
                'properties', jsonb_build_object(
                    'id', n.id,
                    'nta_code', n.nta_code,
                    'name', n.name,
                    'borough', n.borough,
                    'sales_count', coalesce(st.sales_count, 0),
                    'median_price', st.median_price,
                    'median_ppsf', st.median_ppsf
                )
            ) AS feature
            FROM neighborhoods n
            LEFT JOIN stats st ON st.neighborhood_id = n.id
        ) features
        """,
        params,
    )
    return Response(content=row[0], media_type="application/geo+json")


@router.get("/neighborhoods")
def neighborhoods_list():
    """Lightweight list for dropdowns: id, name, borough, total clean sales
    (summed from the materialized monthly stats — no table scan)."""
    row = fetch_one(
        """
        SELECT coalesce(jsonb_agg(r ORDER BY r->>'borough', r->>'name'), '[]'::jsonb)::text
        FROM (
            SELECT jsonb_build_object(
                'id', n.id,
                'nta_code', n.nta_code,
                'name', n.name,
                'borough', n.borough,
                'sales_count', coalesce(sum(ms.sales_count), 0)
            ) AS r
            FROM neighborhoods n
            LEFT JOIN neighborhood_monthly_stats ms ON ms.neighborhood_id = n.id
            GROUP BY n.id
        ) rows
        """
    )
    return Response(content=row[0], media_type="application/json")
