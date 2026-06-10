"""Paged reader for NYC Open Data (Socrata SODA API) with retry/backoff.

All datasets used here are published by the City of New York for public use:
  - w2pb-icbu  DOF Citywide Annualized Calendar Sales (geocoded)
  - usep-8jbt  DOF Rolling Sales (last ~12 months, not geocoded)
  - 9nt8-h7nd  2020 Neighborhood Tabulation Areas (NTA) boundaries
  - 64uk-42ks  PLUTO tax-lot data (BBL -> coordinates)
"""
import time
from collections.abc import Iterator

import httpx

from app.config import settings

BASE = "https://data.cityofnewyork.us/resource"
PAGE_SIZE = 50_000

ANNUALIZED_SALES = "w2pb-icbu"
ROLLING_SALES = "usep-8jbt"
NTA_2020 = "9nt8-h7nd"
PLUTO = "64uk-42ks"


def _headers() -> dict:
    h = {"Accept": "application/json"}
    if settings.socrata_app_token:
        h["X-App-Token"] = settings.socrata_app_token
    return h


def _get_with_retry(client: httpx.Client, url: str, params: dict, attempts: int = 5):
    for attempt in range(attempts):
        try:
            resp = client.get(url, params=params, headers=_headers(), timeout=180)
            if resp.status_code == 200:
                return resp
            if resp.status_code not in (429, 500, 502, 503, 504):
                resp.raise_for_status()
        except httpx.TransportError:
            if attempt == attempts - 1:
                raise
        time.sleep(2**attempt)
    raise RuntimeError(f"Socrata request failed after {attempts} attempts: {url}")


def fetch_pages(dataset: str, where: str | None = None, select: str | None = None,
                page_size: int = PAGE_SIZE) -> Iterator[list[dict]]:
    """Yield successive pages of rows, ordered by :id for stable pagination."""
    offset = 0
    with httpx.Client() as client:
        while True:
            params = {"$order": ":id", "$limit": page_size, "$offset": offset}
            if where:
                params["$where"] = where
            if select:
                params["$select"] = select
            rows = _get_with_retry(client, f"{BASE}/{dataset}.json", params).json()
            if not rows:
                return
            yield rows
            if len(rows) < page_size:
                return
            offset += page_size


def fetch_geojson(dataset: str, limit: int = 1000) -> dict:
    with httpx.Client() as client:
        resp = _get_with_retry(client, f"{BASE}/{dataset}.geojson", {"$limit": limit})
        return resp.json()
