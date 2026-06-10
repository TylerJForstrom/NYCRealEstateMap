"""Buy-side market analytics.

All windows anchor on max(sale_date) in the data (recorded sales lag the
calendar), and every aggregate uses arm's-length, non-outlier sales only.

- momentum:      last 12 months vs the 12 before, per neighborhood
- repeat-sales:  realized annualized appreciation from same-property sale
                 pairs (simplified Case-Shiller approach)
- seasonality:   average volume and median $/ft² by calendar month
- type-trends:   monthly median $/ft² by property type
"""
from fastapi import APIRouter, Query, Response

from ..db import fetch_one

router = APIRouter(prefix="/api/insights", tags=["insights"])

CLEAN = "s.is_arms_length AND NOT s.is_outlier"


@router.get("/momentum")
def momentum(min_sales: int = Query(30, ge=5)):
    """Per neighborhood: median $/ft², median price and sales volume for the
    last 12 data-months vs the previous 12, with percent changes."""
    row = fetch_one(
        f"""
        WITH anchor AS (SELECT max(sale_date) AS d FROM sales),
        per AS (
            SELECT p.neighborhood_id,
                count(*) FILTER (WHERE s.sale_date > (SELECT d FROM anchor) - interval '12 months')::int AS cur_n,
                count(*) FILTER (WHERE s.sale_date <= (SELECT d FROM anchor) - interval '12 months')::int AS prev_n,
                count(*) FILTER (WHERE s.price_per_sqft IS NOT NULL
                        AND s.sale_date > (SELECT d FROM anchor) - interval '12 months')::int AS cur_pn,
                count(*) FILTER (WHERE s.price_per_sqft IS NOT NULL
                        AND s.sale_date <= (SELECT d FROM anchor) - interval '12 months')::int AS prev_pn,
                (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft)
                    FILTER (WHERE s.price_per_sqft IS NOT NULL
                            AND s.sale_date > (SELECT d FROM anchor) - interval '12 months'))::numeric(10,2) AS cur_ppsf,
                (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft)
                    FILTER (WHERE s.price_per_sqft IS NOT NULL
                            AND s.sale_date <= (SELECT d FROM anchor) - interval '12 months'))::numeric(10,2) AS prev_ppsf,
                (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price)
                    FILTER (WHERE s.sale_date > (SELECT d FROM anchor) - interval '12 months'))::numeric(14,2) AS cur_price,
                (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price)
                    FILTER (WHERE s.sale_date <= (SELECT d FROM anchor) - interval '12 months'))::numeric(14,2) AS prev_price
            FROM sales s
            JOIN properties p ON p.id = s.property_id
            WHERE {CLEAN}
              AND p.neighborhood_id IS NOT NULL
              AND s.sale_date > (SELECT d FROM anchor) - interval '24 months'
            GROUP BY 1
        )
        SELECT jsonb_build_object(
            'anchor', (SELECT d FROM anchor),
            'rows', coalesce(jsonb_agg(r ORDER BY (r->>'ppsf_change')::float DESC), '[]'::jsonb)
        )::text
        FROM (
            SELECT jsonb_build_object(
                'id', n.id,
                'name', n.name,
                'borough', n.borough,
                'cur_ppsf', per.cur_ppsf,
                'prev_ppsf', per.prev_ppsf,
                'ppsf_change', round((per.cur_ppsf - per.prev_ppsf) / per.prev_ppsf * 100, 1),
                'cur_price', per.cur_price,
                'price_change', round((per.cur_price - per.prev_price) / nullif(per.prev_price, 0) * 100, 1),
                'cur_n', per.cur_n,
                'prev_n', per.prev_n,
                'ppsf_n', per.cur_pn,
                'volume_change', round((per.cur_n - per.prev_n)::numeric / nullif(per.prev_n, 0) * 100, 1)
            ) AS r
            FROM per
            JOIN neighborhoods n ON n.id = per.neighborhood_id
            -- ppsf medians must each rest on >= min_sales sqft-reporting sales,
            -- or a couple of new-development closings masquerade as a price swing
            WHERE per.cur_n >= %(min_sales)s AND per.prev_n >= %(min_sales)s
              AND per.cur_pn >= %(min_sales)s AND per.prev_pn >= %(min_sales)s
              AND per.cur_ppsf IS NOT NULL AND per.prev_ppsf IS NOT NULL AND per.prev_ppsf > 0
        ) rows
        """,
        {"min_sales": min_sales},
    )
    return Response(content=row[0], media_type="application/json")


@router.get("/repeat-sales")
def repeat_sales(min_pairs: int = Query(20, ge=5)):
    """Realized appreciation from properties that sold twice: annualized
    return per pair, aggregated as medians. Pairs need >= 2 years of holding
    (excludes flips, whose renovation gains read as 'appreciation') and a
    price ratio in [0.3, 10] to drop typos."""
    row = fetch_one(
        f"""
        WITH ordered AS (
            SELECT p.neighborhood_id, p.borough,
                   s.sale_price, s.sale_date,
                   lag(s.sale_price) OVER w AS prev_price,
                   lag(s.sale_date)  OVER w AS prev_date
            FROM sales s
            JOIN properties p ON p.id = s.property_id
            WHERE {CLEAN}
            WINDOW w AS (PARTITION BY s.property_id ORDER BY s.sale_date)
        ),
        pairs AS (
            SELECT neighborhood_id, borough,
                   power((sale_price / prev_price)::float,
                         365.0 / (sale_date - prev_date)) - 1 AS annualized
            FROM ordered
            WHERE prev_price IS NOT NULL AND prev_price > 0
              AND sale_date - prev_date >= 730
              AND sale_price / prev_price BETWEEN 0.3 AND 10
        )
        SELECT jsonb_build_object(
            'citywide', (
                SELECT jsonb_build_object(
                    'pairs', count(*)::int,
                    'annualized', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY annualized) * 100)::numeric, 1))
                FROM pairs
            ),
            'boroughs', (
                SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'borough', borough,
                    'pairs', cnt,
                    'annualized', med) ORDER BY med DESC), '[]'::jsonb)
                FROM (
                    SELECT borough, count(*)::int AS cnt,
                           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY annualized) * 100)::numeric, 1) AS med
                    FROM pairs GROUP BY borough
                ) b
            ),
            'neighborhoods', (
                SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', id, 'name', name, 'borough', borough,
                    'pairs', cnt, 'annualized', med) ORDER BY med DESC), '[]'::jsonb)
                FROM (
                    SELECT n.id, n.name, n.borough, count(*)::int AS cnt,
                           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY pr.annualized) * 100)::numeric, 1) AS med
                    FROM pairs pr
                    JOIN neighborhoods n ON n.id = pr.neighborhood_id
                    GROUP BY n.id, n.name, n.borough
                    HAVING count(*) >= %(min_pairs)s
                ) nb
            )
        )::text
        """,
        {"min_pairs": min_pairs},
    )
    return Response(content=row[0], media_type="application/json")


@router.get("/seasonality")
def seasonality():
    """By calendar month: average sales volume (across years) and median
    $/ft² — when the market is busy and when it's soft."""
    row = fetch_one(
        f"""
        WITH ym AS (
            SELECT date_trunc('month', s.sale_date) AS m, count(*)::int AS n
            FROM sales s WHERE {CLEAN}
            GROUP BY 1
        ),
        vol AS (
            SELECT extract(month FROM m)::int AS month, round(avg(n))::int AS avg_sales
            FROM ym GROUP BY 1
        ),
        ppsf AS (
            SELECT extract(month FROM s.sale_date)::int AS month,
                   (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft))::numeric(10,2) AS median_ppsf
            FROM sales s
            WHERE {CLEAN} AND s.price_per_sqft IS NOT NULL
            GROUP BY 1
        )
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'month', vol.month,
            'avg_sales', vol.avg_sales,
            'median_ppsf', ppsf.median_ppsf) ORDER BY vol.month), '[]'::jsonb)::text
        FROM vol JOIN ppsf USING (month)
        """
    )
    return Response(content=row[0], media_type="application/json")


@router.get("/type-trends")
def type_trends(months: int = Query(48, le=120)):
    """Monthly median sale price by property type. Median price (not $/ft²)
    because condos and co-ops rarely report floor area in DOF data."""
    row = fetch_one(
        f"""
        WITH anchor AS (SELECT max(sale_date) AS d FROM sales)
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'month', month, 'group', grp, 'median_price', med, 'n', n) ORDER BY month), '[]'::jsonb)::text
        FROM (
            SELECT date_trunc('month', s.sale_date)::date AS month,
                   p.property_group AS grp,
                   (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price))::numeric(14,2) AS med,
                   count(*)::int AS n
            FROM sales s
            JOIN properties p ON p.id = s.property_id
            WHERE {CLEAN}
              AND p.property_group IN ('condo', 'coop', 'one_family', 'two_family', 'three_family')
              AND s.sale_date > (SELECT d FROM anchor) - (%(months)s || ' months')::interval
            GROUP BY 1, 2
            HAVING count(*) >= 10
        ) t
        """,
        {"months": months},
    )
    return Response(content=row[0], media_type="application/json")
