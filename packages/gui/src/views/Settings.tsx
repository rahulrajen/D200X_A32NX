import { useEffect, useState } from "preact/hooks";
import { notify } from "../store";
import { send } from "../ws";
import { val } from "../util";

interface Settings {
  doublePressMs: number;
  longPressMs: number;
  keyOrder: "row-major" | "col-major";
  flashMs: number;
  iconSize: number;
}
interface Diag {
  version?: string;
  node?: string;
  platform?: string;
  settings?: Settings;
  layout?: { name: string; mode: string };
}

type NumKey = "doublePressMs" | "longPressMs" | "flashMs" | "iconSize";
const LIMITS: Record<NumKey, [number, number]> = {
  doublePressMs: [120, 800],
  longPressMs: [300, 2000],
  flashMs: [200, 2000],
  iconSize: [72, 512],
};

export function Settings() {
  const [diag, setDiag] = useState<Diag | null>(null);
  /** numeric fields are kept as text while typing so an empty box is never silently sent as 0 */
  const [text, setText] = useState<Record<NumKey, string> | null>(null);
  const [keyOrder, setKeyOrder] = useState<Settings["keyOrder"]>("row-major");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      const r = await fetch("/api/diagnostics");
      const d = (await r.json()) as Diag;
      setDiag(d);
      if (d.settings) {
        setText({
          doublePressMs: String(d.settings.doublePressMs),
          longPressMs: String(d.settings.longPressMs),
          flashMs: String(d.settings.flashMs),
          iconSize: String(d.settings.iconSize),
        });
        setKeyOrder(d.settings.keyOrder);
      }
      setErr("");
    } catch (e) {
      setErr(`Cannot load current settings: ${(e as Error).message}`);
    }
  };
  useEffect(() => void load(), []);

  const problem = (k: NumKey): string => {
    const t = text?.[k] ?? "";
    const n = Number(t);
    const [lo, hi] = LIMITS[k];
    if (t.trim() === "" || !Number.isFinite(n) || !Number.isInteger(n)) return "enter a whole number";
    if (n < lo || n > hi) return `must be between ${lo} and ${hi}`;
    return "";
  };
  const invalid = text ? (Object.keys(LIMITS) as NumKey[]).some((k) => problem(k)) : true;

  const num = (k: NumKey, label: string, hint: string) => {
    const p = problem(k);
    return (
      <label class="field">
        <span>{label}</span>
        <input
          type="number"
          inputMode="numeric"
          min={LIMITS[k][0]}
          max={LIMITS[k][1]}
          step={1}
          value={text?.[k] ?? ""}
          class={p ? "invalid" : ""}
          onInput={(e) => { const v = val(e); setText((t) => (t ? { ...t, [k]: v } : t)); }}
        />
        <small class={p ? "bad" : "muted"}>{p || hint}</small>
      </label>
    );
  };

  const save = (e: Event) => {
    e.preventDefault();
    if (!text || invalid) return notify("Fix the highlighted settings first.", "error");
    send({
      type: "save-settings",
      settings: {
        doublePressMs: Number(text.doublePressMs),
        longPressMs: Number(text.longPressMs),
        keyOrder,
        flashMs: Number(text.flashMs),
        iconSize: Number(text.iconSize),
      },
    });
    setMsg("Saved (applies immediately; flashMs/iconSize apply after bridge restart).");
    setTimeout(() => void load(), 400); // show what the bridge actually accepted
  };

  return (
    <div class="view settings-view">
      <h2>Settings</h2>
      {err && <div class="check error"><div class="check-body">{err}</div></div>}
      {text && (
        <form class="card form" onSubmit={save} noValidate>
          {num("doublePressMs", "Double-press window (ms)", "Two presses within this time = PULL on knobs. Single press = PUSH is sent after this delay.")}
          {num("longPressMs", "Long-press time (ms)", "Hold time for controls that define a long-press action.")}
          <label class="field">
            <span>Key ordering</span>
            <select value={keyOrder} onChange={(e) => setKeyOrder(val(e) as Settings["keyOrder"])}>
              <option value="row-major">row-major (fill left→right, then next row)</option>
              <option value="col-major">col-major (fill top→bottom, then next column)</option>
            </select>
            <small class="muted">If the layout appears in the wrong key order on the device, flip this. See the Dashboard → "Key numbering reported by Studio".</small>
          </label>
          {num("flashMs", "Flash period (ms)", "Blink speed of flashing lights (needs restart).")}
          {num("iconSize", "Icon size (px)", "Raster size the plugin sends to Studio (needs restart).")}
          <div class="row wrap">
            <button type="submit" class="primary" disabled={invalid}>Save settings</button>
            <button type="button" onClick={() => void load()}>Reload</button>
            <span class="muted">{msg}</span>
          </div>
        </form>
      )}
      <div class="card">
        <h3>About</h3>
        <table class="mini">
          <tbody>
            <tr><td>Bridge version</td><td>{diag?.version ?? "?"}</td></tr>
            <tr><td>Node</td><td>{diag?.node ?? "?"}</td></tr>
            <tr><td>Platform</td><td>{diag?.platform ?? "?"}</td></tr>
            <tr><td>Layout</td><td>{diag?.layout ? `${diag.layout.name} (${diag.layout.mode})` : "?"}</td></tr>
            <tr><td>Diagnostics</td><td><a href="/api/diagnostics" download="a32nx-d200x-diagnostics.json">download</a></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
