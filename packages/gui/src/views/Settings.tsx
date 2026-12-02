import { useEffect, useState } from "preact/hooks";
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

export function Settings() {
  const [diag, setDiag] = useState<Diag | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      const r = await fetch("/api/diagnostics");
      const d = (await r.json()) as Diag;
      setDiag(d);
      if (d.settings) setS(d.settings);
      setErr("");
    } catch (e) {
      setErr(`Cannot load current settings: ${(e as Error).message}`);
    }
  };
  useEffect(() => void load(), []);

  const num = (k: keyof Settings, label: string, hint: string, min: number, max: number) => (
    <label class="field">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={s ? (s[k] as number) : 0} onInput={(e) => s && setS({ ...s, [k]: Number(val(e)) })} />
      <small class="muted">{hint}</small>
    </label>
  );

  return (
    <div class="view settings-view">
      <h2>Settings</h2>
      {err && <div class="check error"><div class="check-body">{err}</div></div>}
      {s && (
        <form class="card form" onSubmit={(e) => { e.preventDefault(); send({ type: "save-settings", settings: { ...s } }); setMsg("Saved (applies immediately; flashMs/iconSize apply after bridge restart)."); }}>
          {num("doublePressMs", "Double-press window (ms)", "Two presses within this time = PULL on knobs. Single press = PUSH is sent after this delay.", 120, 800)}
          {num("longPressMs", "Long-press time (ms)", "Hold time for controls that define a long-press action.", 300, 2000)}
          <label class="field">
            <span>Key ordering</span>
            <select value={s.keyOrder} onChange={(e) => setS({ ...s, keyOrder: val(e) as Settings["keyOrder"] })}>
              <option value="row-major">row-major (fill left→right, then next row)</option>
              <option value="col-major">col-major (fill top→bottom, then next column)</option>
            </select>
            <small class="muted">If the layout appears in the wrong key order on the device, flip this. See the Dashboard → "Key numbering reported by Studio".</small>
          </label>
          {num("flashMs", "Flash period (ms)", "Blink speed of flashing lights (needs restart).", 200, 2000)}
          {num("iconSize", "Icon size (px)", "Raster size the plugin sends to Studio (needs restart).", 72, 512)}
          <div class="row">
            <button type="submit" class="primary">Save settings</button>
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
