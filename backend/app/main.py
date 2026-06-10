from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from .db import pool
from .routers import insights, neighborhoods, sales, trends


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool.open()
    yield
    pool.close()


app = FastAPI(
    title="NYC Real Estate Map API",
    description="Market analytics over NYC Department of Finance property sales (NYC Open Data).",
    lifespan=lifespan,
)

# GeoJSON compresses ~10x; worth it for the map payloads.
app.add_middleware(GZipMiddleware, minimum_size=10_000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # dev convenience; restrict for production deploys
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sales.router)
app.include_router(neighborhoods.router)
app.include_router(trends.router)
app.include_router(insights.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}
