"""Data-quality logic: record normalization, dedupe keys, arm's-length
classification, property grouping, and the post-ingest outlier pass.

Pure functions here are unit-tested in tests/test_quality.py; the SQL pass
runs against PostGIS after each ingest.
"""
import hashlib
import re

from app.config import settings

BOROUGHS = {
    "1": "Manhattan", "2": "Bronx", "3": "Brooklyn", "4": "Queens", "5": "Staten Island",
}

# NYC is roughly lat 40.49..40.92, lng -74.27..-73.68; pad a little.
NYC_BOUNDS = (40.4, 41.0, -74.3, -73.6)

# DOF building-class-category code (leading 2 digits) -> coarse group
_GROUP_BY_CODE = {
    "01": "one_family", "02": "two_family", "03": "three_family",
    "04": "condo", "12": "condo", "13": "condo", "15": "condo", "16": "condo",
    "09": "coop", "10": "coop", "11": "coop", "17": "coop",
    "07": "rental", "08": "rental", "14": "rental",
    "05": "vacant_land", "31": "vacant_land",
}


def property_group(category: str | None) -> str:
    if not category:
        return "other"
    code = category.strip()[:2]
    if code in _GROUP_BY_CODE:
        return _GROUP_BY_CODE[code]
    if code.isdigit() and int(code) >= 21:
        return "commercial"
    return "other"


def norm_text(value: str | None) -> str | None:
    if value is None:
        return None
    out = re.sub(r"\s+", " ", value).strip().upper()
    return out or None


def parse_int(value, zero_is_null: bool = True) -> int | None:
    if value in (None, ""):
        return None
    try:
        n = int(float(str(value).replace(",", "")))
    except ValueError:
        return None
    if zero_is_null and n == 0:
        return None
    return n


def parse_coord(lat, lng) -> tuple[float, float] | None:
    """Validate a geocode is plausibly inside NYC; bad geocodes become NULL
    geometry rather than markers in the Atlantic."""
    try:
        la, ln = float(lat), float(lng)
    except (TypeError, ValueError):
        return None
    lat_min, lat_max, lng_min, lng_max = NYC_BOUNDS
    if lat_min <= la <= lat_max and lng_min <= ln <= lng_max:
        return la, ln
    return None


def make_bbl(borough_code: str, block, lot) -> str | None:
    b, blk, lt = str(borough_code).strip(), parse_int(block, False), parse_int(lot, False)
    if b not in BOROUGHS or blk is None or lt is None:
        return None
    return f"{b}{blk:05d}{lt:04d}"


def synthetic_bbl(address: str, apartment: str | None, zip_code: str | None) -> str:
    digest = hashlib.sha1(f"{address}|{apartment or ''}|{zip_code or ''}".encode()).hexdigest()
    return f"ADDR:{digest[:16]}"


def dedupe_key(bbl: str, sale_date: str, sale_price: float) -> str:
    """Identity of a sale across both source datasets (the same transaction
    appears in annualized + rolling)."""
    return hashlib.sha1(f"{bbl}|{sale_date}|{int(sale_price)}".encode()).hexdigest()


def is_arms_length(sale_price: float) -> bool:
    """DOF sales include $0/$10 deed transfers between related parties; these
    are real records but not market signal."""
    return sale_price >= settings.arms_length_min_price


def normalize_sale(raw: dict, source: str) -> dict | None:
    """Map a raw Socrata row (annualized or rolling schema) onto the staging
    shape. Returns None for rows that can't represent a sale at all."""
    price = parse_int(raw.get("sale_price"), zero_is_null=False)
    sale_date = (raw.get("sale_date") or "")[:10]
    address = norm_text(raw.get("address"))
    if price is None or not sale_date or not address:
        return None

    borough = BOROUGHS.get(str(raw.get("borough", "")).strip())
    if borough is None:
        return None

    bbl = norm_text(raw.get("bbl")) or make_bbl(raw.get("borough"), raw.get("block"), raw.get("lot"))
    apartment = norm_text(raw.get("apartment_number"))
    zip_code = norm_text(raw.get("zip_code"))
    if bbl is None:
        bbl = synthetic_bbl(address, apartment, zip_code)
    # Condo units share a building; key units separately when an apartment is present
    # and the source didn't already give a unit-level BBL (annualized does).
    category = norm_text(raw.get("building_class_category"))
    gross_sqft = parse_int(raw.get("gross_square_feet"))
    coord = parse_coord(raw.get("latitude"), raw.get("longitude"))

    return {
        "bbl": bbl,
        "address": address,
        "apartment": apartment,
        "zip_code": zip_code,
        "borough": borough,
        "building_class": norm_text(raw.get("building_class_at_time_of")
                                    or raw.get("building_class_as_of_final")),
        "building_class_category": category,
        "property_group": property_group(category),
        "residential_units": parse_int(raw.get("residential_units")),
        "total_units": parse_int(raw.get("total_units")),
        "land_sqft": parse_int(raw.get("land_square_feet")),
        "gross_sqft": gross_sqft,
        "year_built": parse_int(raw.get("year_built")),
        "lat": coord[0] if coord else None,
        "lng": coord[1] if coord else None,
        "geocode_source": "source" if coord else None,
        "sale_price": price,
        "sale_date": sale_date,
        "source": source,
        "price_per_sqft": round(price / gross_sqft, 2) if (gross_sqft and price) else None,
        "is_arms_length": is_arms_length(price),
        "dedupe_key": dedupe_key(bbl, sale_date, price),
    }


# Robust z-score on ln(price) per neighborhood (median/MAD). Threshold 6 only
# catches typo-grade entries (extra zero), not merely expensive homes.
OUTLIER_SQL = """
WITH base AS (
    SELECT s.id, p.neighborhood_id, ln(s.sale_price) AS lp
    FROM sales s
    JOIN properties p ON p.id = s.property_id
    WHERE s.is_arms_length AND p.neighborhood_id IS NOT NULL AND s.sale_price > 0
),
med AS (
    SELECT neighborhood_id,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY lp) AS m
    FROM base GROUP BY 1
),
mad AS (
    SELECT b.neighborhood_id,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(b.lp - med.m)) AS d
    FROM base b JOIN med USING (neighborhood_id)
    GROUP BY 1
),
flags AS (
    SELECT b.id,
           (mad.d > 0 AND abs(0.6745 * (b.lp - med.m) / mad.d) > %(z)s) AS flag
    FROM base b
    JOIN med USING (neighborhood_id)
    JOIN mad USING (neighborhood_id)
)
UPDATE sales s
SET is_outlier = flags.flag
FROM flags
WHERE s.id = flags.id AND s.is_outlier IS DISTINCT FROM flags.flag
"""

# Hard guards independent of distribution: ppsf outside any plausible NYC range.
PPSF_GUARD_SQL = """
UPDATE sales
SET is_outlier = true
WHERE NOT is_outlier
  AND price_per_sqft IS NOT NULL
  AND (price_per_sqft > 20000 OR price_per_sqft < 25)
"""
