"""Translates query-string filters into SQL fragments with bound parameters.

Every consumer composes these fragments into a query against
`sales s JOIN properties p` — aliases s/p are part of the contract.
"""
from dataclasses import dataclass, field


@dataclass
class SaleFilters:
    min_price: float | None = None
    max_price: float | None = None
    min_sqft: int | None = None
    max_sqft: int | None = None
    boroughs: str | None = None       # comma-separated
    groups: str | None = None         # comma-separated property_group values
    neighborhood_id: int | None = None
    since: str | None = None          # ISO date
    until: str | None = None
    min_units: int | None = None
    include_dirty: bool = False       # include non-arm's-length + outliers

    clauses: list[str] = field(default_factory=list, init=False)
    params: dict = field(default_factory=dict, init=False)

    def build(self) -> tuple[str, dict]:
        c, prm = [], {}
        if not self.include_dirty:
            c.append("s.is_arms_length AND NOT s.is_outlier")
        if self.min_price is not None:
            c.append("s.sale_price >= %(min_price)s")
            prm["min_price"] = self.min_price
        if self.max_price is not None:
            c.append("s.sale_price <= %(max_price)s")
            prm["max_price"] = self.max_price
        if self.min_sqft is not None:
            c.append("p.gross_sqft >= %(min_sqft)s")
            prm["min_sqft"] = self.min_sqft
        if self.max_sqft is not None:
            c.append("p.gross_sqft <= %(max_sqft)s")
            prm["max_sqft"] = self.max_sqft
        if self.boroughs:
            c.append("p.borough = ANY(%(boroughs)s)")
            prm["boroughs"] = [b.strip() for b in self.boroughs.split(",") if b.strip()]
        if self.groups:
            c.append("p.property_group = ANY(%(groups)s)")
            prm["groups"] = [g.strip() for g in self.groups.split(",") if g.strip()]
        if self.neighborhood_id is not None:
            c.append("p.neighborhood_id = %(neighborhood_id)s")
            prm["neighborhood_id"] = self.neighborhood_id
        if self.since:
            c.append("s.sale_date >= %(since)s")
            prm["since"] = self.since
        if self.until:
            c.append("s.sale_date <= %(until)s")
            prm["until"] = self.until
        if self.min_units is not None:
            c.append("p.residential_units >= %(min_units)s")
            prm["min_units"] = self.min_units
        return (" AND ".join(c) if c else "TRUE"), prm
