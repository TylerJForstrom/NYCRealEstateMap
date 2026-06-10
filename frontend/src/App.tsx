import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { api, IS_DEMO } from "./api";
import DashboardPage from "./pages/DashboardPage";
import InsightsPage from "./pages/InsightsPage";
import MapPage from "./pages/MapPage";
import type { Meta } from "./types";
import { num } from "./format";

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);

  useEffect(() => {
    api.meta().then(setMeta).catch(() => setMeta(null));
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">NYC <span>Real Estate</span> Map</div>
        <nav className="nav">
          <NavLink to="/map">Map</NavLink>
          <NavLink to="/dashboard">Dashboard</NavLink>
          <NavLink to="/insights">Insights</NavLink>
        </nav>
        {meta && (
          <div className="meta-badge">
            {IS_DEMO && (
              <>
                <a className="demo-pill" href="https://github.com/TylerJForstrom/NYCRealEstateMap"
                  target="_blank" rel="noopener noreferrer"
                  title="This deployment serves a 25k-sale static snapshot; the full app runs FastAPI + PostGIS — see the repo">
                  static demo
                </a>{" "}
              </>
            )}
            <b>{num(meta.clean_sales_count)}</b> market sales ·{" "}
            <b>{num(meta.properties_count)}</b> properties · data through{" "}
            <b>{meta.max_date ?? "—"}</b> · NYC Open Data (DOF)
          </div>
        )}
      </header>
      <Routes>
        <Route path="/map" element={<MapPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/insights" element={<InsightsPage />} />
        <Route path="*" element={<Navigate to="/map" replace />} />
      </Routes>
    </div>
  );
}
