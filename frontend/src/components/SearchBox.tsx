import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { SearchHit } from "../types";

interface Props {
  onPick: (hit: SearchHit) => void;
}

export default function SearchBox({ onPick }: Props) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    if (q.trim().length < 3) {
      setHits([]);
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    const t = setTimeout(() => {
      api.search(q.trim(), ctl.signal)
        .then((r) => { setHits(r); setOpen(true); })
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  return (
    <div className="searchbox">
      <input
        value={q}
        placeholder="Search address, e.g. 350 5 AVENUE"
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => hits.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
      />
      {open && hits.length > 0 && (
        <div className="search-results">
          {hits.map((h) => (
            <div key={h.pid} onMouseDown={() => { onPick(h); setOpen(false); setQ(h.address); }}>
              {h.address}
              <small>{h.borough}{h.zip_code ? ` · ${h.zip_code}` : ""}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
