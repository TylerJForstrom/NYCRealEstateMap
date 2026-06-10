"""BBL -> (lat, lng) lookup built from PLUTO, used to geocode Rolling Sales
rows (that dataset ships without coordinates).

The full mapping (~860k tax lots, 3 columns) is fetched once and cached in
.data/pluto_coords.csv; subsequent runs load the cache in a second or two.
"""
import csv
import pathlib

from . import socrata

CACHE = pathlib.Path(__file__).resolve().parents[2] / ".data" / "pluto_coords.csv"


def _norm_bbl(raw: str) -> str | None:
    # PLUTO serves bbl as e.g. '1003720009.00000000'
    head = str(raw).split(".")[0].strip()
    return head if head.isdigit() else None


def build_cache() -> int:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with open(CACHE, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["bbl", "lat", "lng"])
        for page in socrata.fetch_pages(socrata.PLUTO, select="bbl,latitude,longitude"):
            for row in page:
                bbl = _norm_bbl(row.get("bbl", ""))
                lat, lng = row.get("latitude"), row.get("longitude")
                if bbl and lat and lng:
                    writer.writerow([bbl, lat, lng])
                    count += 1
            print(f"  pluto cache: {count} rows", flush=True)
    return count


def load() -> dict[str, tuple[float, float]]:
    if not CACHE.exists():
        print("PLUTO coordinate cache missing; downloading (one-time, ~860k rows)...")
        build_cache()
    lookup: dict[str, tuple[float, float]] = {}
    with open(CACHE, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            try:
                lookup[row["bbl"]] = (float(row["lat"]), float(row["lng"]))
            except ValueError:
                continue
    return lookup
