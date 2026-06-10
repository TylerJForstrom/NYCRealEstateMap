from psycopg_pool import ConnectionPool

from .config import settings

# Opened lazily on first use; closed by FastAPI lifespan (see main.py).
pool = ConnectionPool(settings.database_url, min_size=1, max_size=10, open=False)


def fetch_one(sql: str, params=None):
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchone()


def fetch_all(sql: str, params=None):
    with pool.connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchall()
