import { useEffect, useRef, useState } from "preact/hooks";
import type { LogLevel } from "@a32nx-d200x/shared";
import { useStore, notify } from "../store";
import { copyText, describeAction, download, fmtTime, val } from "../util";
import { send } from "../ws";

const LEVELS: LogLevel[] = ["debug", "info", "warn", "error"];

export function Console() {
  const s = useStore((x) => x);
  const [levels, setLevels] = useState<Record<LogLevel, boolean>>({ debug: false, info: true, warn: true, error: true });
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<typeof s.logs | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const evBox = useRef<HTMLDivElement>(null);

  const logs = (paused && frozen ? frozen : s.logs).filter(
    (l) => levels[l.level] && (!source || l.src === source) && (!q || `${l.src} ${l.msg} ${l.data ? JSON.stringify(l.data) : ""}`.toLowerCase().includes(q.toLowerCase())),
  );
  const sources = [...new Set(s.logs.map((l) => l.src))].sort();
  const text = logs.map((l) => `${fmtTime(l.ts)} ${l.level.toUpperCase().padEnd(5)} [${l.src}] ${l.msg}${l.data !== undefined ? " " + JSON.stringify(l.data) : ""}`).join("\n");

  useEffect(() => {
    if (!paused && box.current) box.current.scrollTop = box.current.scrollHeight;
    if (evBox.current) evBox.current.scrollTop = evBox.current.scrollHeight;
  });

  // manual sender
  const [kind, setKind] = useState<"event" | "lvar">("event");
  const [mname, setMname] = useState("");
  const [mval, setMval] = useState("");

  const sendManual = () => {
    if (!mname.trim()) return notify("Enter an event or variable name.", "error");
    const n = mval === "" ? undefined : Number(mval);
    if (n !== undefined && !Number.isFinite(n)) return notify("The value must be a number.", "error");
    if (kind === "event") send({ type: "fire-action", action: { type: "event", name: mname.trim(), ...(n !== undefined ? { param: n } : {}) } });
    else send({ type: "fire-action", action: { type: "lvar", name: mname.trim(), op: "set", value: n ?? 0 } });
  };

  return (
    <div class="view console-view">
      <div class="card logcard">
        <h2>Console</h2>
        <div class="row wrap">
          {LEVELS.map((l) => (
            <label key={l} class={"inline lvl " + l}>
              <input type="checkbox" checked={levels[l]} onChange={(e) => setLevels({ ...levels, [l]: (e.target as HTMLInputElement).checked })} /> {l}
            </label>
          ))}
          <select value={source} onChange={(e) => setSource(val(e))} aria-label="Source filter">
            <option value="">all sources</option>
            {sources.map((x) => <option key={x}>{x}</option>)}
          </select>
          <input type="search" placeholder="Search…" value={q} onInput={(e) => setQ(val(e))} aria-label="Search log" />
          <button type="button" class="sm" onClick={() => { if (!paused) setFrozen(s.logs); setPaused(!paused); }}>{paused ? "▶ Resume" : "⏸ Pause"}</button>
          <button type="button" class="sm" onClick={() => copyText(text)}>Copy</button>
          <button type="button" class="sm" onClick={() => download("bridge-log.txt", text)}>Download</button>
          <button type="button" class="sm danger" onClick={() => send({ type: "clear-log" })}>Clear</button>
          <span class="muted">{logs.length} lines</span>
        </div>
        <div class="log" ref={box} role="log" aria-live="off">
          {logs.map((l, i) => (
            <div key={i} class={"ln " + l.level}>
              <span class="ts">{fmtTime(l.ts)}</span> <span class="lv">{l.level}</span> <span class="src">[{l.src}]</span> {l.msg}
              {l.data !== undefined && <span class="muted"> {JSON.stringify(l.data)}</span>}
            </div>
          ))}
        </div>
      </div>

      <div class="card evcard">
        <h3>Sent to sim</h3>
        <div class="evlist" ref={evBox}>
          {s.events.length === 0 && <div class="muted pad">Nothing sent yet. Press a key or use the sender below.</div>}
          {s.events.map((e, i) => (
            <div key={i} class={e.ok ? "ok-line" : "bad-line"}>
              <span class="ts">{fmtTime(e.ts)}</span> {e.ok ? "✔" : "✖"} {describeAction(e.action)} {e.error ? `— ${e.error}` : ""}
            </div>
          ))}
        </div>
        <h4>Manual sender</h4>
        <form class="row wrap" onSubmit={(e) => { e.preventDefault(); sendManual(); }}>
          <select value={kind} onChange={(e) => setKind(val(e) as "event" | "lvar")} aria-label="Kind">
            <option value="event">event</option>
            <option value="lvar">L-var set</option>
          </select>
          <input class="grow" placeholder={kind === "event" ? "A32NX.FCU_HDG_PUSH" : "L:A32NX_…"} value={mname} onInput={(e) => setMname(val(e))} aria-label="Name" />
          <input class="w-sm" type="number" placeholder={kind === "event" ? "param" : "value"} value={mval} onInput={(e) => setMval(val(e))} aria-label="Value" />
          <button type="submit" class="primary">Send</button>
        </form>
      </div>
    </div>
  );
}
