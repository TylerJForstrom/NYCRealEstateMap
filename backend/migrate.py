"""Tiny forward-only SQL migration runner.

Usage: python migrate.py
Applies backend/migrations/*.sql in filename order, tracking what ran in
schema_migrations. Each migration runs in its own transaction.
"""
import pathlib
import sys

import psycopg

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from app.config import settings  # noqa: E402

MIGRATIONS_DIR = pathlib.Path(__file__).parent / "migrations"


def main() -> None:
    with psycopg.connect(settings.database_url) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            " name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
        )
        conn.commit()
        applied = {r[0] for r in conn.execute("SELECT name FROM schema_migrations")}
        for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if path.name in applied:
                continue
            print(f"applying {path.name} ...", flush=True)
            conn.execute(path.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (path.name,))
            conn.commit()
    print("migrations up to date")


if __name__ == "__main__":
    main()
