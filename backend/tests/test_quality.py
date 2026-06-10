from pipeline.quality import (
    dedupe_key,
    is_arms_length,
    make_bbl,
    normalize_sale,
    norm_text,
    parse_coord,
    parse_int,
    property_group,
)


def test_property_group_mapping():
    assert property_group("01 ONE FAMILY DWELLINGS") == "one_family"
    assert property_group("13 CONDOS - ELEVATOR APARTMENTS") == "condo"
    assert property_group("10 COOPS - ELEVATOR APARTMENTS") == "coop"
    assert property_group("07 RENTALS - WALKUP APARTMENTS") == "rental"
    assert property_group("22 STORE BUILDINGS") == "commercial"
    assert property_group(None) == "other"


def test_parse_int_zero_is_null():
    assert parse_int("0") is None
    assert parse_int("0", zero_is_null=False) == 0
    assert parse_int("2,021") == 2021
    assert parse_int("junk") is None


def test_coord_validation_rejects_non_nyc():
    assert parse_coord("40.7169", "-74.0025") == (40.7169, -74.0025)
    assert parse_coord("34.05", "-118.24") is None  # LA geocode mishap
    assert parse_coord(None, None) is None


def test_make_bbl_zero_pads():
    assert make_bbl("1", "372", "9") == "1003720009"
    assert make_bbl("9", "372", "9") is None  # invalid borough


def test_norm_text_collapses_whitespace():
    assert norm_text("07  RENTALS -  WALKUP    APARTMENTS") == "07 RENTALS - WALKUP APARTMENTS"
    assert norm_text("  ") is None


def test_arms_length_flags_deed_transfers():
    assert not is_arms_length(0)
    assert not is_arms_length(10)
    assert is_arms_length(450_000)


def test_dedupe_key_is_stable_across_sources():
    a = dedupe_key("1003720009", "2025-06-01", 1_250_000)
    b = dedupe_key("1003720009", "2025-06-01", 1_250_000)
    assert a == b
    assert dedupe_key("1003720009", "2025-06-02", 1_250_000) != a


ANNUALIZED_ROW = {
    "borough": "1", "neighborhood": "CHINATOWN",
    "building_class_category": "13 CONDOS - ELEVATOR APARTMENTS",
    "block": "172", "lot": "1490", "address": "50 FRANKLIN STREET, S9B",
    "apartment_number": "S9B", "zip_code": "10013",
    "residential_units": "1", "total_units": "1",
    "land_square_feet": "0", "gross_square_feet": "850", "year_built": "2007",
    "building_class_at_time_of": "RS", "sale_price": "1590000",
    "sale_date": "2024-06-21T00:00:00.000",
    "latitude": "40.716951", "longitude": "-74.0025", "bbl": "1001727504",
}


def test_normalize_annualized_row():
    rec = normalize_sale(ANNUALIZED_ROW, "annualized")
    assert rec is not None
    assert rec["bbl"] == "1001727504"
    assert rec["borough"] == "Manhattan"
    assert rec["sale_price"] == 1_590_000
    assert rec["sale_date"] == "2024-06-21"
    assert rec["price_per_sqft"] == round(1_590_000 / 850, 2)
    assert rec["property_group"] == "condo"
    assert rec["is_arms_length"]
    assert rec["geocode_source"] == "source"
    assert rec["land_sqft"] is None  # "0" -> unknown


def test_normalize_rolling_row_builds_bbl():
    row = dict(ANNUALIZED_ROW)
    del row["bbl"], row["latitude"], row["longitude"]
    rec = normalize_sale(row, "rolling")
    assert rec is not None
    assert rec["bbl"] == "1001721490"  # borough 1, block 172, lot 1490
    assert rec["lat"] is None and rec["geocode_source"] is None


def test_normalize_rejects_unsaleable_rows():
    assert normalize_sale({"sale_price": "100", "sale_date": ""}, "annualized") is None
    assert normalize_sale({}, "annualized") is None


def test_zero_dollar_sale_kept_but_flagged():
    row = dict(ANNUALIZED_ROW, sale_price="0")
    rec = normalize_sale(row, "annualized")
    assert rec is not None
    assert rec["sale_price"] == 0
    assert not rec["is_arms_length"]
    assert rec["price_per_sqft"] is None
