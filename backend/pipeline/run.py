"""Pipeline CLI.

  python -m pipeline.run neighborhoods            # load NTA polygons
  python -m pipeline.run sales --since 2022-01-01 [--source annualized|rolling|both]
  python -m pipeline.run quality                   # outlier pass + stats refresh
  python -m pipeline.run all --since 2022-01-01    # everything, in order
  python -m pipeline.run daily                     # incremental: 90-day tail of both sources

Schedule `daily` via cron / Windows Task Scheduler / the docker-compose
pipeline service (see README).
"""
import argparse
from datetime import date

from . import ingest, pluto


def cmd_sales(source: str, since: str) -> None:
    sources = ["annualized", "rolling"] if source == "both" else [source]
    for src in sources:
        lookup = pluto.load() if src == "rolling" else None
        print(f"ingesting {src} sales since {since} ...")
        stats = ingest.ingest_sales(src, since, pluto_lookup=lookup)
        print(f"{src}: {stats}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="pipeline")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("neighborhoods")
    p_sales = sub.add_parser("sales")
    p_sales.add_argument("--since", default=f"{date.today().year - 2}-01-01")
    p_sales.add_argument("--source", choices=["annualized", "rolling", "both"], default="annualized")
    sub.add_parser("quality")
    p_all = sub.add_parser("all")
    p_all.add_argument("--since", default=f"{date.today().year - 2}-01-01")
    sub.add_parser("daily")

    args = parser.parse_args()
    if args.cmd == "neighborhoods":
        ingest.ingest_neighborhoods()
    elif args.cmd == "sales":
        cmd_sales(args.source, args.since)
        ingest.post_ingest_quality()
    elif args.cmd == "quality":
        ingest.post_ingest_quality()
    elif args.cmd == "all":
        ingest.ingest_neighborhoods()
        cmd_sales("both", args.since)
        ingest.post_ingest_quality()
    elif args.cmd == "daily":
        since = ingest.incremental_since()
        cmd_sales("both", since)
        ingest.post_ingest_quality()


if __name__ == "__main__":
    main()
