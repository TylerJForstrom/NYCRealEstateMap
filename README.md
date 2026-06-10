# NYC Real Estate Map

Full-stack market-analytics platform for New York City real estate: an
interactive map of 300k+ property sales with clustering, heatmap and
neighborhood choropleth layers, plus a trends dashboard — built on **real,
legally public data** from NYC Open Data.

![stack](https://img.shields.io/badge/stack-FastAPI%20·%20PostGIS%20·%20React%20·%20MapLibre-blue)

![Clustered sales map](docs/screenshots/map-clusters.png)

| Heatmap | Neighborhood choropleth |
|---|---|
| ![Heatmap](docs/screenshots/map-heatmap.png) | ![Choropleth](docs/screenshots/map-choropleth.png) |

![Trends dashboard](docs/screenshots/dashboard.png)

![Market insights](docs/screenshots/insights-quadrant.png)

## Data sources (all public, no scraping)

| Dataset | ID | Role |
|---|---|---|
| [DOF: Citywide Annualized Calendar Sales](https://data.cityofnewyork.us/d/w2pb-icbu) | `w2pb-icbu` | Historical sales, geocoded (lat/long, BBL, NTA) |
| [DOF: Rolling Sales](https://data.cityofnewyork.us/d/usep-8jbt) | `usep-8jbt` | Freshest ~12 months (geocoded via PLUTO join) |
| [2020 Neighborhood Tabulation Areas](https://data.cityofnewyork.us/d/9nt8-h7nd) | `9nt8-h7nd` | Official neighborhood polygons |
| [PLUTO](https://data.cityofnewyork.us/d/64uk-42ks) | `64uk-42ks` | BBL → coordinates lookup for Rolling Sales |

These are *recorded sales* (deeds), not active listings — listing feeds
(Zillow/StreetEasy) prohibit scraping. Sales data gives real prices, real
dates, and full price history for repeat sales. Two caveats inherent to the
source: no bed/bath counts (filters use property type, units, floor area
instead) and no days-on-market (the dashboard shows sales velocity instead).

## Architecture

```
NYC Open Data (Socrata) ──► pipeline (Python)            React + TS + MapLibre GL
  paged fetch, retry          normalize / dedupe    ┌──►  clustered map, heatmap,
                              arm's-length filter   │     choropleth, search,
                              outlier flag (MAD)    │     trends dashboard
                                   │                │
                                   ▼                │
                          PostgreSQL + PostGIS ──► FastAPI
                            GIST indexes,            GeoJSON built in SQL,
                            ST_Contains NTA join,    gzip, bbox & attribute
                            materialized stats       filters
```

- **All geospatial work happens in PostGIS** — bbox queries hit a GIST index,
  neighborhood assignment is `ST_Contains`, polygons are simplified with
  `ST_SimplifyPreserveTopology` server-side.
- **Map handles 10k+ markers** via MapLibre GL clustering over a single
  GeoJSON source (up to 40k features per request, gzip ~10x).
- **Data quality:** cross-source dedupe (SHA1 of BBL+date+price), $0/$10 deed
  transfers flagged non-arm's-length, robust z-score (median/MAD on ln price,
  per neighborhood) outlier flags, $/ft² sanity guards, NYC-bounds geocode
  validation, zero-as-missing normalization.
- **Freshness:** `pipeline.run daily` re-pulls a 90-day tail of both datasets
  (DOF revises recent records); dedupe keys make re-runs idempotent.

## Run locally (this machine, portable toolchain)

The repo was set up with a self-contained toolchain in `.tools/` (PostgreSQL
17 + PostGIS 3.6 and Node 24, no admin install). One command:

```powershell
.\scripts\dev.ps1     # DB :5433, API :8000, UI :5173
```

First-time setup from scratch (any machine with Python 3.12 + Node 18+ +
PostgreSQL/PostGIS):

```bash
# 1. database — create db `nycrealestate` with PostGIS, then:
cd backend
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
cp .env.example .env                  # point DATABASE_URL at your server
.venv/Scripts/python migrate.py

# 2. data (~10 min for 3 years of sales)
.venv/Scripts/python -m pipeline.run neighborhoods
.venv/Scripts/python -m pipeline.run sales --source annualized --since 2022-01-01
# optional freshest months (downloads a one-time PLUTO geocode cache):
.venv/Scripts/python -m pipeline.run sales --source rolling --since 2025-06-01

# 3. backend
.venv/Scripts/python -m uvicorn app.main:app --port 8000

# 4. frontend
cd ../frontend && npm install && npm run dev
```

## Run with Docker (cloud-ready)

```bash
docker compose up --build
# UI on :8080, API on :8000; the pipeline container refreshes data daily.
# Seed once: docker compose exec pipeline python -m pipeline.run all --since 2022-01-01
```

## Daily updates

- **Windows:** `.\scripts\schedule_daily.ps1` registers a 6 AM Task Scheduler job.
- **cron:** `0 6 * * * cd /path/backend && .venv/bin/python -m pipeline.run daily`
- **Docker:** the `pipeline` service loops `daily` every 24 h.

Optional: set `SOCRATA_APP_TOKEN` in `backend/.env` (free from NYC Open Data)
for higher API rate limits.

## API

Interactive docs at `http://localhost:8000/docs`. Highlights:

| Endpoint | Purpose |
|---|---|
| `GET /api/sales/geojson?bbox=&min_price=&groups=condo,coop&since=` | Map features (latest sale per property), filters in SQL |
| `GET /api/properties/{id}` | Property detail + full sale history |
| `GET /api/neighborhoods/geojson` | NTA polygons + median price / $/ft² for choropleth |
| `GET /api/trends?neighborhood_id=&months=48` | Monthly median price, $/ft², volume |
| `GET /api/distribution?neighborhood_id=` | Price histogram (p1–p99, SQL `width_bucket`) |
| `GET /api/search?q=` | Trigram address search |
| `GET /api/meta` | Filter metadata + dataset freshness |
| `GET /api/insights/momentum` | Per-neighborhood YoY $/ft², price & volume change (12 mo vs prior 12) |
| `GET /api/insights/repeat-sales` | Realized annualized appreciation from same-property sale pairs (≥2 yr holding) |
| `GET /api/insights/seasonality` | Average volume & median $/ft² by calendar month |
| `GET /api/insights/type-trends` | Monthly median price by property type |

The **Insights** tab turns these into buy-side analysis: a price-level vs.
momentum quadrant chart (cheap-and-rising vs. expensive-and-falling),
top rising/falling neighborhoods, realized returns by borough computed from
repeat sales of the same properties, market liquidity shifts, seasonality,
and a methodology card covering the data's sharp edges (composition shifts,
closing lag, missing floor area for co-ops/condos).

## Tests

```bash
cd backend && .venv/Scripts/python -m pytest tests/ -q
```

## Repo layout

```
backend/
  app/            FastAPI (routers, SQL, filters)
  migrations/     plain SQL, applied by migrate.py
  pipeline/       Socrata ingest, quality, PLUTO geocode cache, CLI
  tests/
frontend/
  src/components/ MapView (MapLibre layers), filters, search, detail panel
  src/pages/      MapPage, DashboardPage (Recharts)
scripts/          dev.ps1, schedule_daily.ps1
docker-compose.yml
```

## Phase 2 ideas (not in MVP)

Price alerts on new sales matching criteria · month-by-month time slider
(the `since`/`until` API params already support it) · comparable-sale analysis
("X% over neighborhood median $/ft²") · multi-city via additional Socrata
adapters.
