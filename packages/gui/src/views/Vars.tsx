import { useEffect, useMemo, useState } from "preact/hooks";
import { parseVar, varsOfControl } from "@a32nx-d200x/shared";
import { useStore } from "../store";
import { copyText, fmtAge, val } from "../util";
import { watchAll } from "../actions";
import { notify } from "../store";
import { send } from "../ws";

const writeVar = (name: string, value: number) => {
  if (!Number.isFinite(value)) return notify("Enter a valid number.", "error");
  if (confirm(`Write ${value} to ${name} in the sim?

This changes the aircraft state immediately.`)) send({ type: "set-var", name, value });
};

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <div class="muted">not enough samples yet</div>;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const w = 300;
  const h = 70;
  const span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - 4 - ((v - min) / span) * (h - 8)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} class="spark" role="img" aria-label="history">
      <polyline points={pts} fill="none" stroke="var(--amber)" stroke-width="2" />
      <text x="4" y="12" class="sparktxt">{max}</text>
      <text x="4" y={h - 4} class="sparktxt">{min}</text>
    </svg>
  );
}

export function Vars() {
  const s = useStore((x) => x);
  const [q, setQ] = useState("");
  const [onlyNever, setOnlyNever] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [wval, setWval] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const usedBy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of s.controls)
      for (const v of varsOfControl(e.control)) {
        const k = parseVar({ name: v.name, unit: v.unit }).key;
        if (!m.has(k)) m.set(k, []);
        m.get(k)!.push(e.control.id);
      }
    return m;
  }, [s.controls]);

  const keys = Object.keys(s.vars)
    .filter((k) => (!q || k.toLowerCase().includes(q.toLowerCase())) && (!onlyNever || s.vars[k].value === null))
    .sort();
  const neverCount = Object.values(s.vars).filter((v) => v.value === null).length;
  const selInfo = sel ? s.vars[sel] : undefined;

  return (
    <div class="view vars-view">
      <div class="vtable card">
        <h2>Variables <span class="muted">{keys.length}/{Object.keys(s.vars).length} · <span class={neverCount ? "bad" : ""}>{neverCount} never received</span></span></h2>
        <div class="row wrap">
          <input type="search" placeholder="Filter…" value={q} onInput={(e) => setQ(val(e))} aria-label="Filter variables" />
          <label class="inline"><input type="checkbox" checked={onlyNever} onChange={(e) => setOnlyNever((e.target as HTMLInputElement).checked)} /> only never-received</label>
          <button type="button" onClick={watchAll}>Watch all catalog vars…</button>
        </div>
        <form class="row wrap" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { send({ type: "watch-var", name: name.trim(), unit: unit.trim() || undefined }); setName(""); } }}>
          <input class="grow" placeholder="Watch a variable: L:A32NX_… or A:AUTOPILOT MASTER" value={name} onInput={(e) => setName(val(e))} aria-label="Variable name" />
          <input class="w-sm" placeholder="unit (A: only)" value={unit} onInput={(e) => setUnit(val(e))} aria-label="Unit" />
          <button type="submit">Watch</button>
        </form>
        <div class="tscroll">
          <table class="data">
            <thead><tr><th>Variable</th><th>Value</th><th>Updated</th><th>Used by</th></tr></thead>
            <tbody>
              {keys.map((k) => {
                const v = s.vars[k];
                const recent = v.changedAt && now - v.changedAt < 1500;
                return (
                  <tr key={k} class={(sel === k ? "sel " : "") + (recent ? "flash" : "")} onClick={() => setSel(k)} tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(k)}>
                    <td class="mono">{k}</td>
                    <td class={"mono " + (v.value === null ? "bad" : "")}>{v.value === null ? "never" : String(v.value)}</td>
                    <td class="muted">{fmtAge(v.ts, now)}</td>
                    <td class="muted">{usedBy.get(k)?.length ?? 0}</td>
                  </tr>
                );
              })}
              {keys.length === 0 && <tr><td colSpan={4} class="muted pad">No variables yet — they appear once controls are on screen or you watch them.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <aside class="card vdetail">
        {!sel ? (
          <p class="muted">Select a variable.</p>
        ) : (
          <>
            <h3 class="mono wrap-any">{sel}</h3>
            <div class="bigval">{selInfo ? (selInfo.value === null ? <span class="bad">never received</span> : String(selInfo.value)) : "—"}</div>
            {selInfo?.value === null && <p class="muted">The sim never answered for this name. Check spelling and whether the variable exists in the loaded aircraft.</p>}
            <Spark data={s.history[sel] ?? []} />
            <div class="row wrap">
              <input class="w-sm" type="number" placeholder="value" value={wval} onInput={(e) => setWval(val(e))} aria-label="Value to write" />
              <button type="button" class="sm" disabled={wval === ""} onClick={() => writeVar(sel, Number(wval))}>Write</button>
              <button type="button" class="sm" onClick={() => writeVar(sel, 0)}>Write 0</button>
              <button type="button" class="sm" onClick={() => writeVar(sel, 1)}>Write 1</button>
              <button type="button" class="sm" onClick={() => copyText(sel)}>Copy name</button>
              <button type="button" class="sm" onClick={() => send({ type: "unwatch-var", name: sel })} title="Stop watching (stays subscribed if a control needs it)">Unwatch</button>
            </div>
            <h4>Used by controls</h4>
            {(usedBy.get(sel) ?? []).length === 0 ? (
              <p class="muted">No catalog control uses this variable.</p>
            ) : (
              <ul class="usedby">
                {(usedBy.get(sel) ?? []).map((id) => (
                  <li key={id}><a href={`#/controls/${encodeURIComponent(id)}`}>{id}</a></li>
                ))}
              </ul>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
