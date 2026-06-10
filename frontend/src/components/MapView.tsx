import maplibregl, { Map as MLMap, MapMouseEvent, Popup } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { money } from "../format";

export type LayerMode = "points" | "heat" | "choropleth";

interface Props {
  sales: GeoJSON.FeatureCollection | null;
  ntas: GeoJSON.FeatureCollection | null;
  mode: LayerMode;
  onSelectProperty: (pid: number) => void;
  flyTo: { lng: number; lat: number; pid: number; ts: number } | null;
}

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const NYC_CENTER: [number, number] = [-73.96, 40.7128];

// Shared price color ramp (markers + legend).
export const PRICE_STOPS: [number, string][] = [
  [250_000, "#46c2ff"],
  [750_000, "#5be8c4"],
  [1_500_000, "#ffe54f"],
  [3_000_000, "#ffa03d"],
  [6_000_000, "#ff4d5e"],
];

export const PPSF_STOPS: [number, string][] = [
  [300, "#1c3f5e"],
  [600, "#2d6f8e"],
  [900, "#41a3a3"],
  [1_300, "#ffd166"],
  [1_800, "#ff7d4d"],
];

function priceColorExpr(): maplibregl.ExpressionSpecification {
  const expr: unknown[] = ["interpolate", ["linear"], ["get", "price"]];
  for (const [v, c] of PRICE_STOPS) expr.push(v, c);
  return expr as maplibregl.ExpressionSpecification;
}

function ppsfColorExpr(): maplibregl.ExpressionSpecification {
  const expr: unknown[] = [
    "step", ["coalesce", ["get", "median_ppsf"], -1],
    "rgba(60,70,85,0.45)",  // no data
    0, PPSF_STOPS[0][1],
  ];
  for (const [v, c] of PPSF_STOPS.slice(1)) expr.push(v, c);
  return expr as maplibregl.ExpressionSpecification;
}

export default function MapView({ sales, ntas, mode, onSelectProperty, flyTo }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const loadedRef = useRef(false);
  const salesRef = useRef(sales);
  const ntasRef = useRef(ntas);
  const modeRef = useRef(mode);
  const selectRef = useRef(onSelectProperty);
  selectRef.current = onSelectProperty;

  // ---- init once ----
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      center: NYC_CENTER,
      zoom: 10.1,
      maxBounds: [[-74.6, 40.3], [-73.3, 41.1]],
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    mapRef.current = map;

    map.on("load", () => {
      map.addSource("sales", {
        type: "geojson",
        data: salesRef.current ?? { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 46,
      });
      // Unclustered copy for the heatmap: a heatmap over a clustered source
      // would only see one point per cluster.
      map.addSource("sales-raw", {
        type: "geojson",
        data: salesRef.current ?? { type: "FeatureCollection", features: [] },
      });
      map.addSource("ntas", {
        type: "geojson",
        data: ntasRef.current ?? { type: "FeatureCollection", features: [] },
      });

      map.addLayer({
        id: "nta-fill", type: "fill", source: "ntas",
        paint: { "fill-color": ppsfColorExpr(), "fill-opacity": 0.62 },
      });
      map.addLayer({
        id: "nta-line", type: "line", source: "ntas",
        paint: { "line-color": "#9fb6c9", "line-width": 0.7, "line-opacity": 0.5 },
      });

      map.addLayer({
        id: "heat", type: "heatmap", source: "sales-raw", maxzoom: 15,
        paint: {
          "heatmap-weight": ["interpolate", ["linear"], ["get", "price"], 0, 0.02, 1_000_000, 0.12, 5_000_000, 0.5],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 9, 0.25, 12, 0.9, 15, 2.2],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 9, 7, 12, 14, 15, 26],
          "heatmap-color": [
            "interpolate", ["linear"], ["heatmap-density"],
            0, "rgba(0,0,0,0)",
            0.2, "#16325c",
            0.4, "#2d6f8e",
            0.6, "#41a3a3",
            0.8, "#ffd166",
            1, "#ff4d5e",
          ],
          "heatmap-opacity": 0.85,
        },
      });

      map.addLayer({
        id: "clusters", type: "circle", source: "sales",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], "#2d6f8e", 100, "#41a3a3", 750, "#ffa03d", 3000, "#ff4d5e"],
          "circle-radius": ["step", ["get", "point_count"], 14, 100, 19, 750, 26, 3000, 33],
          "circle-opacity": 0.85,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "rgba(255,255,255,0.25)",
        },
      });
      map.addLayer({
        id: "cluster-count", type: "symbol", source: "sales",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11.5,
        },
        paint: { "text-color": "#0f1419" },
      });
      map.addLayer({
        id: "points", type: "circle", source: "sales",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": priceColorExpr(),
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3, 14, 5.5, 16, 8],
          "circle-opacity": 0.88,
          "circle-stroke-width": 0.8,
          "circle-stroke-color": "rgba(0,0,0,0.45)",
        },
      });

      // -- interactions --
      map.on("click", "clusters", async (e: MapMouseEvent) => {
        const f = map.queryRenderedFeatures(e.point, { layers: ["clusters"] })[0];
        const clusterId = f.properties?.cluster_id;
        const src = map.getSource("sales") as maplibregl.GeoJSONSource;
        const zoom = await src.getClusterExpansionZoom(clusterId);
        map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
      });

      const popup = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });
      map.on("mouseenter", "points", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as { price: number; ppsf: number | null; date: string };
        popup
          .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
          .setHTML(
            `<div class="popup-price">${money(p.price)}</div>` +
            `<div class="popup-addr">${p.ppsf ? money(p.ppsf) + "/ft² · " : ""}sold ${p.date}</div>`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "points", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });
      map.on("click", "points", (e) => {
        const f = e.features?.[0];
        if (f?.properties?.pid != null) selectRef.current(Number(f.properties.pid));
      });
      map.on("mouseenter", "clusters", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "clusters", () => { map.getCanvas().style.cursor = ""; });

      map.on("click", "nta-fill", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as { name: string; borough: string; median_ppsf: number | null; sales_count: number };
        new Popup({ offset: 6 })
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="popup-price">${p.name}</div>` +
            `<div class="popup-addr">${p.borough} · ${p.sales_count ?? 0} sales · median ${p.median_ppsf ? money(p.median_ppsf) + "/ft²" : "n/a"}</div>`,
          )
          .addTo(map);
      });

      loadedRef.current = true;
      applyMode(map, modeRef.current);
    });

    return () => {
      loadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---- data updates ----
  useEffect(() => {
    salesRef.current = sales;
    const map = mapRef.current;
    if (map && loadedRef.current && sales) {
      (map.getSource("sales") as maplibregl.GeoJSONSource | undefined)?.setData(sales);
      (map.getSource("sales-raw") as maplibregl.GeoJSONSource | undefined)?.setData(sales);
    }
  }, [sales]);

  useEffect(() => {
    ntasRef.current = ntas;
    const map = mapRef.current;
    if (map && loadedRef.current && ntas) {
      (map.getSource("ntas") as maplibregl.GeoJSONSource | undefined)?.setData(ntas);
    }
  }, [ntas]);

  useEffect(() => {
    modeRef.current = mode;
    const map = mapRef.current;
    if (map && loadedRef.current) applyMode(map, mode);
  }, [mode]);

  useEffect(() => {
    if (!flyTo || !mapRef.current) return;
    mapRef.current.flyTo({ center: [flyTo.lng, flyTo.lat], zoom: 16.5, speed: 1.6 });
    selectRef.current(flyTo.pid);
  }, [flyTo]);

  return <div ref={containerRef} className="map-container" />;
}

function applyMode(map: MLMap, mode: LayerMode) {
  const vis = (ids: string[], on: boolean) =>
    ids.forEach((id) => map.setLayoutProperty(id, "visibility", on ? "visible" : "none"));
  vis(["clusters", "cluster-count", "points"], mode === "points");
  vis(["heat"], mode === "heat");
  vis(["nta-fill", "nta-line"], mode === "choropleth");
}
