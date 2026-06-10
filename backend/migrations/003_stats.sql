-- Precomputed monthly stats per neighborhood. Refreshed by the pipeline after
-- each ingest (REFRESH MATERIALIZED VIEW CONCURRENTLY once populated).

CREATE MATERIALIZED VIEW neighborhood_monthly_stats AS
SELECT
    p.neighborhood_id,
    date_trunc('month', s.sale_date)::date AS month,
    count(*)::int AS sales_count,
    (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.sale_price))::numeric(14,2) AS median_price,
    avg(s.sale_price)::numeric(14,2) AS avg_price,
    (percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_sqft)
        FILTER (WHERE s.price_per_sqft IS NOT NULL))::numeric(10,2) AS median_ppsf,
    (avg(s.price_per_sqft)
        FILTER (WHERE s.price_per_sqft IS NOT NULL))::numeric(10,2) AS avg_ppsf
FROM sales s
JOIN properties p ON p.id = s.property_id
WHERE s.is_arms_length
  AND NOT s.is_outlier
  AND p.neighborhood_id IS NOT NULL
GROUP BY 1, 2
WITH NO DATA;

CREATE UNIQUE INDEX neighborhood_monthly_stats_pk
    ON neighborhood_monthly_stats (neighborhood_id, month);
