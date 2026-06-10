"""Map-facing endpoints: GeoJSON of properties (latest qualifying sale each)
and per-property detail with full sale history.

All spatial filtering happens in PostGIS (bbox && GIST index); the API never
filters coordinates in Python.
"""
from fastapi import APIRouter, Depends, HTTPException, Query, Response

from ..config import settings
from ..db import fetch_one
from ..filters import SaleFilters

router = APIRouter(prefix="/api", tags=["sales"])


def sale_filters(
    min_price: float | None = None,
    max_price: float | None = None,
    min_sqft: int | None = None,
    max_sqft: int | None = None,
    boroughs: str | None = None,
    groups: str | None = None,
    neighborhood_id: int | None = None,
    since: str | None = None,
    until: str | None = None,
    min_units: int | None = None,
    include_dirty: bool = False,
) -> SaleFilters:
    return SaleFilters(
        min_price=min_price, max_price=max_price,
        min_sqft=min_sqft, max_sqft=max_sqft,
        boroughs=boroughs, groups=groups,
        neighborhood_id=neighborhood_id,
        since=since, until=until,
        min_units=min_units, include_dirty=include_dirty,
    )


@router.get("/sales/geojson")
def sales_geojson(
    bbox: str | None = Query(None, description="west,south,east,north (WGS84)"),
    limit: int = Query(None),
    filters: SaleFilters = Depends(sale_filters),
):
    """GeoJSON FeatureCollection: one feature per property, carrying its most
    recent sale that matches the filters. Built entirely in SQL."""
    where, params = filters.build()
    if bbox:
        try:
            w, s, e, n = (float(x) for x in bbox.split(","))
        except ValueError:
            raise HTTPException(400, "bbox must be 'west,south,east,north'")
        where += " AND p.geom && ST_MakeEnvelope(%(w)s, %(s)s, %(e)s, %(n)s, 4326)"
        params.update(w=w, s=s, e=e, n=n)
    params["limit"] = min(limit or settings.default_map_features, settings.max_map_features)

    row = fetch_one(
        f"""
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', coalesce(jsonb_agg(feature), '[]'::jsonb)
        )::text
        FROM (
            SELECT DISTINCT ON (p.id) jsonb_build_object(
                'type', 'Feature',
                'geometry', ST_AsGeoJSON(p.geom, 6)::jsonb,
                'properties', jsonb_build_object(
                    'pid',   p.id,
                    'price', s.sale_price,
                    'ppsf',  s.price_per_sqft,
                    'date',  s.sale_date,
                    'group', p.property_group
                )
            ) AS feature
            FROM sales s
            JOIN properties p ON p.id = s.property_id
            WHERE p.geom IS NOT NULL AND {where}
            ORDER BY p.id, s.sale_date DESC
            LIMIT %(limit)s
        ) features
        """,
        params,
    )
    return Response(content=row[0], media_type="application/geo+json")


@router.get("/properties/{property_id}")
def property_detail(property_id: int):
    row = fetch_one(
        """
        SELECT jsonb_build_object(
            'id', p.id,
            'bbl', p.bbl,
            'address', p.address,
            'apartment', p.apartment,
            'zip_code', p.zip_code,
            'borough', p.borough,
            'building_class', p.building_class,
            'building_class_category', p.building_class_category,
            'property_group', p.property_group,
            'residential_units', p.residential_units,
            'total_units', p.total_units,
            'land_sqft', p.land_sqft,
            'gross_sqft', p.gross_sqft,
            'year_built', p.year_built,
            'neighborhood', n.name,
            'neighborhood_id', n.id,
            'lng', ST_X(p.geom),
            'lat', ST_Y(p.geom),
            'sales', (
                SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'price', s.sale_price,
                    'date', s.sale_date,
                    'ppsf', s.price_per_sqft,
                    'arms_length', s.is_arms_length,
                    'outlier', s.is_outlier,
                    'source', s.source
                ) ORDER BY s.sale_date), '[]'::jsonb)
                FROM sales s WHERE s.property_id = p.id
            )
        )::text
        FROM properties p
        LEFT JOIN neighborhoods n ON n.id = p.neighborhood_id
        WHERE p.id = %(id)s
        """,
        {"id": property_id},
    )
    if row is None:
        raise HTTPException(404, "property not found")
    return Response(content=row[0], media_type="application/json")


@router.get("/search")
def search_address(q: str = Query(..., min_length=3), limit: int = Query(10, le=25)):
    """Fuzzy address search (pg_trgm) for the map's fly-to box."""
    row = fetch_one(
        """
        SELECT coalesce(jsonb_agg(r), '[]'::jsonb)::text
        FROM (
            SELECT jsonb_build_object(
                'pid', p.id,
                'address', p.address,
                'borough', p.borough,
                'zip_code', p.zip_code,
                'lng', ST_X(p.geom),
                'lat', ST_Y(p.geom)
            ) AS r
            FROM properties p
            WHERE p.geom IS NOT NULL
              AND (p.address ILIKE %(prefix)s OR p.address %% %(q)s)
            ORDER BY similarity(p.address, %(q)s) DESC
            LIMIT %(limit)s
        ) hits
        """,
        {"q": q.upper(), "prefix": q.upper() + "%", "limit": limit},
    )
    return Response(content=row[0], media_type="application/json")
