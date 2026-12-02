import { useMemo, useState } from "preact/hooks";
import type { ControlDef } from "@a32nx-d200x/shared";
import { controlMap, useStore } from "../store";
import { navDef, scopeOf, val } from "../util";
import { getState } from "../store";
import { ControlIcon } from "./Icon";

/** Searchable, grouped control list. Items are draggable (dataTransfer "text/control"). */
export function Palette({
  onPick,
  selected,
  includeNav = true,
  max = 400,
  size = 44,
}: {
  onPick: (id: string) => void;
  selected?: string | null;
  includeNav?: boolean;
  max?: number;
  size?: number;
}) {
  const controls = useStore((s) => s.controls);
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const list: ControlDef[] = controls.map((e) => e.control);
    if (includeNav) for (const id of ["nav.prev", "nav.menu", "nav.next"]) list.push(navDef(id));
    const term = q.trim().toLowerCase();
    const m = new Map<string, ControlDef[]>();
    let n = 0;
    for (const c of list) {
      if (term && !`${c.id} ${c.label} ${c.panel} ${c.icon.legend.join(" ")}`.toLowerCase().includes(term)) continue;
      if (n++ >= max) break;
      if (!m.has(c.panel)) m.set(c.panel, []);
      m.get(c.panel)!.push(c);
    }
    return [...m.entries()];
  }, [controls, q, includeNav, max]);
  const s = getState();
  void controlMap;
  return (
    <div class="palette">
      <input type="search" placeholder="Search controls…" value={q} onInput={(e) => setQ(val(e))} aria-label="Search controls" />
      <div class="palette-list">
        {groups.length === 0 && <div class="muted pad">No controls match.</div>}
        {groups.map(([panel, list]) => (
          <details key={panel} open={!!q || groups.length < 4}>
            <summary>
              {panel} <span class="muted">({list.length})</span>
            </summary>
            <div class="palette-grid">
              {list.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  class={"pitem" + (selected === c.id ? " sel" : "")}
                  draggable
                  onDragStart={(e) => e.dataTransfer?.setData("text/control", c.id)}
                  onClick={() => onPick(c.id)}
                  title={`${c.id}\n${c.label}`}
                >
                  <ControlIcon control={c} scope={scopeOf(c, s)} size={size} />
                  <span class="pname">{c.label}</span>
                </button>
              ))}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
