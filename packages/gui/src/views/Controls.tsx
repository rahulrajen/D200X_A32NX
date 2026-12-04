import { useEffect, useMemo, useState } from "preact/hooks";
import {
  validateControl,
  type Action,
  type ControlDef,
  type IconKind,
  type LightColor,
  type LightDef,
} from "@a32nx-d200x/shared";
import { ActionList } from "../components/ActionEditor";
import { ControlIcon } from "../components/Icon";
import { controlMap, useStore, type CatalogEntry } from "../store";
import { ACTION_KINDS, checked, describeAction, scopeOf, val } from "../util";
import { send } from "../ws";

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const KINDS: IconKind[] = ["pb", "fcu-button", "master", "switch", "selector", "fcu-knob", "baro-knob", "readout", "nav"];
const COLORS: LightColor[] = ["white", "amber", "green", "blue", "red", "cyan", "magenta"];
const CONF = ["doc", "source", "tested", "guess"] as const;

const TEMPLATES: Record<string, (id: string) => ControlDef> = {
  "Overhead pushbutton (FAULT + ON)": (id) => ({
    id, panel: "Overhead / NEW", label: "New pushbutton", input: "key",
    vars: { fault: "L:A32NX_OVHD_X_PB_HAS_FAULT", on: "L:A32NX_OVHD_X_PB_IS_ON" },
    icon: { kind: "pb", legend: ["NEW"], lights: [
      { pos: "top", label: "FAULT", color: "amber", on: "fault" },
      { pos: "bottom", label: "ON", color: "blue", on: "on" } ] },
    inputs: { press: [{ type: "lvar", name: "L:A32NX_OVHD_X_PB_IS_ON", op: "toggle" }] },
    confidence: "guess",
  }),
  "Glareshield button (single light)": (id) => ({
    id, panel: "Glareshield / NEW", label: "New button", input: "key",
    vars: { lit: "L:A32NX_X_LIGHT_ON" },
    icon: { kind: "fcu-button", legend: ["NEW"], lights: [{ pos: "single", label: "", color: "green", on: "lit" }] },
    inputs: { press: [{ type: "event", name: "A32NX.X_PUSH" }] },
    confidence: "guess",
  }),
  "Momentary button (press and hold)": (id) => ({
    id, panel: "Overhead / NEW", label: "Momentary", input: "key",
    vars: { st: "L:A32NX_X_IS_PRESSED" },
    icon: { kind: "pb", legend: ["HOLD"], lights: [{ pos: "single", label: "ON", color: "white", on: "st" }] },
    inputs: {
      press: [{ type: "lvar", name: "L:A32NX_X_IS_PRESSED", op: "set", value: 1 }],
      release: [{ type: "lvar", name: "L:A32NX_X_IS_PRESSED", op: "set", value: 0 }],
    },
    confidence: "guess",
  }),
  "Two-position switch": (id) => ({
    id, panel: "Overhead / NEW", label: "New switch", input: "key",
    vars: { pos: "L:A32NX_X_SWITCH" },
    icon: { kind: "switch", legend: ["SW"], positions: ["OFF", "ON"], position: "pos" },
    inputs: { press: [{ type: "lvar", name: "L:A32NX_X_SWITCH", op: "toggle" }] },
    confidence: "guess",
  }),
  "Rotary selector (dial)": (id) => ({
    id, panel: "Overhead / NEW", label: "New selector", input: "dial",
    vars: { pos: "L:A32NX_X_KNOB" },
    icon: { kind: "selector", legend: ["SEL"], positions: ["A", "B", "C"], position: "pos" },
    inputs: {
      cw: [{ type: "lvar", name: "L:A32NX_X_KNOB", op: "set", value: "min(pos + 1, 2)" }],
      ccw: [{ type: "lvar", name: "L:A32NX_X_KNOB", op: "set", value: "max(pos - 1, 0)" }],
    },
    confidence: "guess",
  }),
  "FCU-style knob (push/pull)": (id) => ({
    id, panel: "Glareshield / NEW", label: "New knob", input: "dial",
    vars: { v: "L:A32NX_X_VALUE", m: "L:A32NX_X_MANAGED" },
    icon: { kind: "fcu-knob", legend: ["KNOB"], value: { expr: "v", format: "%03d", managed: "m" } },
    inputs: {
      cw: [{ type: "event", name: "A32NX.X_INC" }], ccw: [{ type: "event", name: "A32NX.X_DEC" }],
      push: [{ type: "event", name: "A32NX.X_PUSH" }], pull: [{ type: "event", name: "A32NX.X_PULL" }],
    },
    confidence: "guess",
  }),
  "Read-out tile": (id) => ({
    id, panel: "Instrument / NEW", label: "New readout", input: "key",
    vars: { v: "L:A32NX_X" },
    icon: { kind: "readout", legend: ["VALUE"], value: { expr: "v", format: "%d", unit: "unit" } },
    inputs: {}, confidence: "guess",
  }),
};

function Field({ label, children }: { label: string; children: preact.ComponentChildren }) {
  return (
    <label class="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Controls({ param }: { param?: string }) {
  const s = useStore((x) => x);
  const cm = controlMap(s);
  const [q, setQ] = useState("");
  const [panel, setPanel] = useState("");
  const [conf, setConf] = useState("");
  const [src, setSrc] = useState("");
  const [inp, setInp] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [selId, setSelId] = useState<string | null>(param ? decodeURIComponent(param) : null);
  const [draft, setDraft] = useState<ControlDef | null>(null);
  const [origId, setOrigId] = useState<string | null>(null);
  const [tab, setTab] = useState<"form" | "json" | "preview">("form");
  const [raw, setRaw] = useState("");
  const [rawErr, setRawErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (param) setSelId(decodeURIComponent(param));
  }, [param]);

  const panels = useMemo(() => [...new Set(s.controls.map((e) => e.control.panel))].sort(), [s.controls]);
  const problemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of s.controls) if (validateControl(e.control).length) ids.add(e.control.id);
    for (const p of s.problems) for (const e of s.controls) if (p.includes(e.control.id + ":")) ids.add(e.control.id);
    return ids;
  }, [s.controls, s.problems]);

  const list = s.controls.filter((e) => {
    const c = e.control;
    if (q && !`${c.id} ${c.label} ${c.panel} ${c.icon.legend.join(" ")}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (panel && c.panel !== panel) return false;
    if (conf && c.confidence !== conf) return false;
    if (src && e.source !== src) return false;
    if (inp && c.input !== inp) return false;
    if (onlyProblems && !problemIds.has(c.id)) return false;
    return true;
  });

  // load draft when selection changes
  useEffect(() => {
    if (!selId) return;
    const e = cm.get(selId);
    if (e) {
      setDraft(clone(e.control));
      setOrigId(e.control.id);
      setRaw(JSON.stringify(e.control, null, 2));
      setRawErr("");
      setMsg("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, s.controls.length]);

  const update = (c: ControlDef) => {
    setDraft(c);
    setRaw(JSON.stringify(c, null, 2));
    setRawErr("");
  };
  const problems = draft ? validateControl(draft) : [];
  const entry: CatalogEntry | undefined = origId ? cm.get(origId) : undefined;
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(entry?.control);

  const save = (c = draft) => {
    if (!c) return;
    send({ type: "save-control", file: "user.json", control: c });
    setSelId(c.id);
    setOrigId(c.id);
    setMsg("Saved to data/controls/user.json (a user override replaces the default with the same id).");
  };
  const newFrom = (name: string) => {
    const id = prompt("Id for the new control (e.g. ovhd.elec.new)", "user.new");
    if (!id) return;
    if (cm.has(id)) return alert("That id already exists.");
    const c = TEMPLATES[name](id);
    setSelId(null);
    setDraft(c);
    setOrigId(null);
    setRaw(JSON.stringify(c, null, 2));
    setTab("form");
    setMsg("New control (not saved yet).");
  };
  const duplicate = () => {
    if (!draft) return;
    const id = prompt("Id of the copy", draft.id + ".copy");
    if (!id || cm.has(id)) return;
    const c = { ...clone(draft), id, label: draft.label + " (copy)", confidence: "guess" as const };
    setSelId(null);
    setOrigId(null);
    update(c);
    setMsg("Copy (not saved yet).");
  };

  return (
    <div class="view controls-view">
      <div class="clist card">
        <h2>Controls <span class="muted">{list.length}/{s.controls.length}</span></h2>
        <input type="search" placeholder="Search id, label, legend…" value={q} onInput={(e) => setQ(val(e))} aria-label="Search" />
        <div class="row wrap filters">
          <select value={panel} onChange={(e) => setPanel(val(e))} aria-label="Panel">
            <option value="">all panels</option>
            {panels.map((p) => <option key={p}>{p}</option>)}
          </select>
          <select value={conf} onChange={(e) => setConf(val(e))} aria-label="Confidence">
            <option value="">any confidence</option>
            {CONF.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select value={src} onChange={(e) => setSrc(val(e))} aria-label="Source">
            <option value="">any source</option>
            <option value="default">default</option>
            <option value="user">user</option>
          </select>
          <select value={inp} onChange={(e) => setInp(val(e))} aria-label="Input">
            <option value="">key+dial</option>
            <option value="key">key</option>
            <option value="dial">dial</option>
            <option value="both">both</option>
          </select>
          <label class="inline"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(checked(e))} /> with problems</label>
        </div>
        <div class="row">
          <select id="tpl" aria-label="Template">
            {Object.keys(TEMPLATES).map((t) => <option key={t}>{t}</option>)}
          </select>
          <button type="button" class="sm" onClick={() => newFrom((document.getElementById("tpl") as HTMLSelectElement).value)}>+ New</button>
        </div>
        <div class="clist-items">
          {list.map((e) => (
            <button type="button" key={e.control.id} class={"citem" + (e.control.id === origId ? " sel" : "")} onClick={() => setSelId(e.control.id)}>
              <ControlIcon control={e.control} scope={scopeOf(e.control, s)} size={40} />
              <span class="ctext">
                <b>{e.control.label}</b>
                <span class="muted">{e.control.id}</span>
              </span>
              <span class={"conf " + e.control.confidence}>{e.control.confidence}</span>
              {e.source === "user" && <span class="badge info">user</span>}
              {problemIds.has(e.control.id) && <span class="badge bad">!</span>}
            </button>
          ))}
        </div>
      </div>

      <div class="cedit card">
        {!draft ? (
          <p class="muted">Select a control on the left, or create a new one from a template.</p>
        ) : (
          <>
            <div class="row wrap">
              <ControlIcon control={draft} scope={scopeOf(draft, s)} size={72} />
              <div class="grow">
                <h3>{draft.label} <span class="muted">{draft.id}</span></h3>
                <div class="muted">
                  {entry ? `source: ${entry.source}${entry.source === "default" ? " (saving creates a user override)" : ""}` : "new, unsaved"}
                  {dirty && <span class="badge warn"> ● unsaved</span>}
                </div>
              </div>
              <button type="button" class="primary" disabled={problems.length > 0 || !dirty} onClick={() => save()}>Save</button>
              <button
                type="button"
                disabled={!entry || entry.control.confidence === "tested"}
                onClick={() => {
                  if (!entry) return;
                  if (dirty && !confirm("You have unsaved edits. 'Mark as tested' saves ONLY the stored definition with confidence=tested; your edits stay unsaved. Continue?")) return;
                  if (confirm(`Mark ${entry.control.id} as tested?

Only do this once you have seen it work in the real sim. It is saved as a user override in data/controls/user.json.`)) save({ ...entry.control, confidence: "tested" });
                }}
                title="Confirm that this control works in the sim"
              >
                Mark as tested
              </button>
              <button type="button" onClick={duplicate}>Duplicate</button>
              <button type="button" class="danger" disabled={!entry || entry.source !== "user"} onClick={() => { if (confirm(`Delete the user definition of ${draft.id}? A shipped default (if any) is restored.`)) { send({ type: "delete-control", id: draft.id }); setSelId(null); setDraft(null); } }}>
                Delete override
              </button>
            </div>
            {msg && <div class="muted">{msg}</div>}
            {problems.length > 0 && (
              <div class="check error"><div class="check-body"><b>{problems.length} validation problem(s)</b><pre class="items">{problems.join("\n")}</pre></div></div>
            )}
            <div class="tabs sub" role="tablist">
              {(["form", "json", "preview"] as const).map((t) => (
                <button type="button" key={t} role="tab" aria-selected={tab === t} class={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                  {t === "form" ? "Structured" : t === "json" ? "Raw JSON" : "Preview & test"}
                </button>
              ))}
            </div>
            {tab === "form" && <Form c={draft} onChange={update} />}
            {tab === "json" && (
              <div>
                <textarea
                  class="json"
                  spellcheck={false}
                  value={raw}
                  onInput={(e) => {
                    const t = val(e);
                    setRaw(t);
                    try {
                      const o = JSON.parse(t) as ControlDef;
                      if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("must be a JSON object");
                      if (typeof o.id !== "string" || !o.id) throw new Error("missing string 'id'");
                      if (!o.icon || typeof o.icon !== "object" || !Array.isArray(o.icon.legend)) throw new Error("missing 'icon' with a legend array");
                      if (!o.vars || typeof o.vars !== "object") throw new Error("missing 'vars' object");
                      o.inputs ??= {};
                      setDraft(o);
                      setRawErr("");
                    } catch (er) {
                      setRawErr((er as Error).message);
                    }
                  }}
                />
                {rawErr ? <div class="bad">JSON error: {rawErr}</div> : <div class="ok-line">JSON OK</div>}
              </div>
            )}
            {tab === "preview" && <Preview c={draft} />}
          </>
        )}
      </div>
    </div>
  );
}

function Form({ c, onChange }: { c: ControlDef; onChange: (c: ControlDef) => void }) {
  const set = <K extends keyof ControlDef>(k: K, v: ControlDef[K]) => onChange({ ...c, [k]: v });
  const setIcon = (patch: Partial<ControlDef["icon"]>) => onChange({ ...c, icon: { ...c.icon, ...patch } });
  const s = useStore((x) => x);
  const rows: [string, string][] = Object.entries(c.vars).map(([k, n]) => [k, typeof n === "string" ? n : n.name]);
  const setVars = (r: [string, string][]) => set("vars", Object.fromEntries(r));
  const lights = c.icon.lights ?? [];
  const setLight = (i: number, patch: Partial<LightDef>) => setIcon({ lights: lights.map((l, n) => (n === i ? { ...l, ...patch } : l)) });
  const v = c.icon.value;
  return (
    <div class="form">
      <div class="grid2">
        <Field label="id"><input value={c.id} onInput={(e) => set("id", val(e))} /></Field>
        <Field label="label"><input value={c.label} onInput={(e) => set("label", val(e))} /></Field>
        <Field label="panel"><input value={c.panel} onInput={(e) => set("panel", val(e))} /></Field>
        <Field label="input">
          <select value={c.input} onChange={(e) => set("input", val(e) as ControlDef["input"])}>
            <option>key</option><option>dial</option><option>both</option>
          </select>
        </Field>
        <Field label="confidence">
          <select value={c.confidence} onChange={(e) => set("confidence", val(e) as ControlDef["confidence"])}>
            {CONF.map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label="tags (comma separated)"><input value={(c.tags ?? []).join(",")} onInput={(e) => set("tags", val(e).split(",").map((t) => t.trim()).filter(Boolean))} /></Field>
      </div>
      <Field label="notes"><textarea rows={2} value={c.notes ?? ""} onInput={(e) => set("notes", val(e))} /></Field>

      <h4>Variables (alias → name)</h4>
      <table class="mini">
        <tbody>
          {rows.map(([a, name], i) => {
            const key = name.includes(":") ? name : `L:${name}`;
            const info = s.vars[key];
            return (
              <tr key={i}>
                <td><input class="w-alias" value={a} onInput={(e) => setVars(rows.map((r, k) => (k === i ? [val(e), r[1]] : r)))} aria-label="alias" /></td>
                <td><input class="wide" value={name} onInput={(e) => setVars(rows.map((r, k) => (k === i ? [r[0], val(e)] : r)))} aria-label="variable name" /></td>
                <td class={"mono " + (info && info.value === null ? "bad" : "")}>{info ? (info.value === null ? "never" : String(info.value)) : "—"}</td>
                <td>
                  <button type="button" class="sm" onClick={() => send({ type: "watch-var", name })}>watch</button>
                  <button type="button" class="sm danger" onClick={() => setVars(rows.filter((_, k) => k !== i))}>✕</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" class="sm" onClick={() => set("vars", { ...c.vars, [`v${rows.length + 1}`]: "L:" })}>+ variable</button>

      <h4>Icon</h4>
      <div class="grid2">
        <Field label="kind">
          <select value={c.icon.kind} onChange={(e) => setIcon({ kind: val(e) as IconKind })}>
            {KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </Field>
        <Field label="legend (one line per row)">
          <textarea rows={2} value={c.icon.legend.join("\n")} onInput={(e) => setIcon({ legend: val(e).split("\n") })} />
        </Field>
        <Field label="legend colour (CSS)"><input value={c.icon.legendColor ?? ""} onInput={(e) => setIcon({ legendColor: val(e) || undefined })} /></Field>
        <Field label="latched (expr)"><input value={c.icon.latched ?? ""} onInput={(e) => setIcon({ latched: val(e) || undefined })} /></Field>
        <Field label="disabled (expr)"><input value={c.icon.disabled ?? ""} onInput={(e) => setIcon({ disabled: val(e) || undefined })} /></Field>
        <Field label="positions (comma separated)"><input value={(c.icon.positions ?? []).join(",")} onInput={(e) => setIcon({ positions: val(e) ? val(e).split(",") : undefined })} /></Field>
        <Field label="position (expr → index)"><input value={c.icon.position ?? ""} onInput={(e) => setIcon({ position: val(e) || undefined })} /></Field>
      </div>

      <h5>Lights</h5>
      {lights.map((l, i) => (
        <div class="row wrap lightrow" key={i}>
          <select value={l.pos} onChange={(e) => setLight(i, { pos: val(e) as LightDef["pos"] })}><option>top</option><option>bottom</option><option>single</option></select>
          <input class="w-sm" value={l.label} onInput={(e) => setLight(i, { label: val(e) })} placeholder="label" aria-label="light label" />
          <select value={l.color} onChange={(e) => setLight(i, { color: val(e) as LightColor })}>{COLORS.map((x) => <option key={x}>{x}</option>)}</select>
          <input class="grow" value={l.on} onInput={(e) => setLight(i, { on: val(e) })} placeholder="on (expr)" aria-label="light on" />
          <input class="grow" value={l.flash ?? ""} onInput={(e) => setLight(i, { flash: val(e) || undefined })} placeholder="flash (expr)" aria-label="light flash" />
          <button type="button" class="sm danger" onClick={() => setIcon({ lights: lights.filter((_, n) => n !== i) })}>✕</button>
        </div>
      ))}
      <button type="button" class="sm" onClick={() => setIcon({ lights: [...lights, { pos: "single", label: "ON", color: "green", on: "" }] })}>+ light</button>

      <h5>Value display</h5>
      {v ? (
        <div class="grid2">
          <Field label="expr"><input value={v.expr} onInput={(e) => setIcon({ value: { ...v, expr: val(e) } })} /></Field>
          <Field label="format"><input value={v.format ?? ""} onInput={(e) => setIcon({ value: { ...v, format: val(e) || undefined } })} /></Field>
          <Field label="dashes (expr)"><input value={v.dashes ?? ""} onInput={(e) => setIcon({ value: { ...v, dashes: val(e) || undefined } })} /></Field>
          <Field label="dash text"><input value={v.dashText ?? ""} onInput={(e) => setIcon({ value: { ...v, dashText: val(e) || undefined } })} /></Field>
          <Field label="managed dot (expr)"><input value={v.managed ?? ""} onInput={(e) => setIcon({ value: { ...v, managed: val(e) || undefined } })} /></Field>
          <Field label="unit text"><input value={v.unit ?? ""} onInput={(e) => setIcon({ value: { ...v, unit: val(e) || undefined } })} /></Field>
          <Field label="colour">
            <select value={v.color ?? ""} onChange={(e) => setIcon({ value: { ...v, color: (val(e) || undefined) as LightColor | undefined } })}>
              <option value="">default</option>{COLORS.map((x) => <option key={x}>{x}</option>)}
            </select>
          </Field>
          <button type="button" class="sm danger" onClick={() => setIcon({ value: undefined })}>remove value display</button>
        </div>
      ) : (
        <button type="button" class="sm" onClick={() => setIcon({ value: { expr: "", format: "%d" } })}>+ value display</button>
      )}

      <h4>Inputs</h4>
      {ACTION_KINDS.map((k) => (
        <details key={k} open={!!c.inputs[k]?.length}>
          <summary>{k} <span class="muted">({c.inputs[k]?.length ?? 0})</span> {describeInputs(c.inputs[k])}</summary>
          <ActionList
            actions={c.inputs[k] ?? []}
            onChange={(a) => {
              const inputs = { ...c.inputs, [k]: a };
              if (!a.length) delete inputs[k];
              onChange({ ...c, inputs });
            }}
            onTest={(a) => send({ type: "fire-action", action: a, control: c.id })}
          />
        </details>
      ))}
    </div>
  );
}

const describeInputs = (a?: Action[]) => (a?.length ? <span class="muted">{a.map(describeAction).join("; ").slice(0, 80)}</span> : null);

function Preview({ c }: { c: ControlDef }) {
  const s = useStore((x) => x);
  const aliases = Object.keys(c.vars);
  const live = scopeOf(c, s);
  const [vals, setVals] = useState<Record<string, number>>({});
  const [useLive, setUseLive] = useState(true);
  const [flash, setFlash] = useState(true);
  const scope = useLive ? live : Object.fromEntries(aliases.map((a) => [a, vals[a] ?? 0]));
  const lastEv = s.events.slice(-6).reverse();
  return (
    <div class="preview">
      <div class="row wrap">
        <ControlIcon control={c} scope={scope} size={144} flashOn={flash} />
        <div class="grow">
          <label class="inline"><input type="checkbox" checked={useLive} onChange={(e) => setUseLive(checked(e))} /> follow live sim values</label>
          <label class="inline"><input type="checkbox" checked={flash} onChange={(e) => setFlash(checked(e))} /> flash phase on</label>
          {!useLive && aliases.map((a) => (
            <div class="row" key={a}>
              <code class="w-alias">{a}</code>
              <button type="button" class="sm" onClick={() => setVals({ ...vals, [a]: vals[a] ? 0 : 1 })}>{vals[a] ? "1" : "0"}</button>
              <input type="range" min={-100} max={50000} step={1} value={vals[a] ?? 0} onInput={(e) => setVals({ ...vals, [a]: Number(val(e)) })} class="grow" aria-label={`${a} slider`} />
              <input type="number" class="w-sm" value={vals[a] ?? 0} onInput={(e) => setVals({ ...vals, [a]: Number(val(e)) })} aria-label={`${a} value`} />
            </div>
          ))}
        </div>
      </div>
      <h4>Test actions (sent to the sim now)</h4>
      {ACTION_KINDS.filter((k) => c.inputs[k]?.length).map((k) => (
        <div key={k}>
          <span class="muted">{k}</span>
          {c.inputs[k]!.map((a, i) => (
            <div class="row" key={i}>
              <code class="grow">{describeAction(a)}</code>
              <button type="button" class="sm" onClick={() => send({ type: "fire-action", action: a, control: c.id })}>Fire</button>
            </div>
          ))}
        </div>
      ))}
      {lastEv.length > 0 && (
        <>
          <h5>Results</h5>
          {lastEv.map((e, i) => <div key={i} class={e.ok ? "ok-line" : "bad-line"}>{e.ok ? "✔" : "✖"} {describeAction(e.action)} {e.error ? `— ${e.error}` : ""}</div>)}
        </>
      )}
    </div>
  );
}
