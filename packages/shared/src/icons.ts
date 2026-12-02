/**
 * SVG icon renderer. Pure string output so it runs in Node (bridge), the browser
 * (GUI preview) and the Ulanzi plugin (which rasterises the SVG to PNG on a canvas).
 *
 * The look follows the FlyByWire A32NX cockpit: dark panel, dark pushbutton face,
 * white legends, light bars that glow amber / white / blue / green when lit.
 */
import type { ControlDef, LightColor, LightDef } from "./schema.js";
import { evaluate, formatValue, truthy, type Scope } from "./expr.js";

export interface RenderOpts {
  /** Flashing lights are lit when true. Bridge toggles this ~2 Hz. */
  flashOn?: boolean;
  /** Sim not connected: show everything dimmed with a small marker. */
  offline?: boolean;
  /** Highlight (e.g. key currently pressed). */
  pressed?: boolean;
  /** Show a debug badge with this text (e.g. slot id) in the corner. */
  badge?: string;
  /** Render for a D200X knob display (126x140, large numbers) instead of a square key. */
  dial?: boolean;
}

const W = 144;

const LIT: Record<LightColor, string> = {
  white: "#f5f7fa",
  amber: "#ffb000",
  green: "#22e866",
  blue: "#2ea8ff",
  red: "#ff3232",
  cyan: "#3df0ff",
  magenta: "#ff62f2",
};
const DIM_TEXT = "#4a4f57";
const DIM_FILL = "#17191d";
const FONT = "Arial, Helvetica, sans-serif";
const MONO = "Consolas, 'Courier New', monospace";
const LCD = "#ff9a1f";

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Font size so `text` fits in `maxW` px (viewBox units), capped at `max`. */
function fit(text: string, maxW: number, max: number): number {
  const w = Math.max(1, text.length) * 0.62;
  return Math.min(max, Math.floor(maxW / w));
}

function text(
  s: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  extra = "",
  family = FONT,
): string {
  return `<text x="${x}" y="${y}" font-family="${family}" font-weight="700" font-size="${size}" fill="${fill}" text-anchor="middle" ${extra}>${esc(s)}</text>`;
}

function defs(): string {
  return `<defs>
<linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#363b43"/><stop offset="1" stop-color="#22262c"/></linearGradient>
<linearGradient id="knob" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b515b"/><stop offset="1" stop-color="#1c1f24"/></linearGradient>
<filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>`;
}

function frame(inner: string, opts: RenderOpts, disabled = false): string {
  const badge = opts.badge
    ? `<rect x="0" y="0" width="${Math.max(24, opts.badge.length * 8 + 8)}" height="16" fill="#000" opacity=".6"/>` +
      text(opts.badge, Math.max(24, opts.badge.length * 8 + 8) / 2, 12, 11, "#9aa")
    : "";
  const offline = opts.offline
    ? `<rect width="${W}" height="${W}" fill="#000" opacity=".45"/><circle cx="130" cy="14" r="6" fill="#ff3232"/>`
    : "";
  const pressed = opts.pressed
    ? `<rect x="3" y="3" width="${W - 6}" height="${W - 6}" rx="12" fill="none" stroke="#fff" stroke-width="3" opacity=".8"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}" width="${W}" height="${W}">${defs()}<rect width="${W}" height="${W}" fill="#0d0f12"/><g${
    disabled ? ' opacity=".35"' : ""
  }>${inner}</g>${pressed}${offline}${badge}</svg>`;
}

function lightOn(l: LightDef, scope: Scope, opts: RenderOpts): boolean {
  if (!truthy(l.on, scope)) return false;
  if (l.flash && truthy(l.flash, scope)) return opts.flashOn !== false;
  return true;
}

function bar(l: LightDef, x: number, y: number, w: number, h: number, on: boolean): string {
  const c = LIT[l.color];
  const size = fit(l.label, w - 8, Math.floor(h * 0.62));
  if (on) {
    return (
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${c}" filter="url(#glow)"/>` +
      text(l.label, x + w / 2, y + h / 2 + size * 0.35, size, "#0b0c0e")
    );
  }
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${DIM_FILL}" stroke="#2a2d33" stroke-width="1.5"/>` +
    text(l.label, x + w / 2, y + h / 2 + size * 0.35, size, DIM_TEXT)
  );
}

function legendLines(
  lines: string[],
  cx: number,
  cy: number,
  color: string,
  maxW: number,
  maxSize: number,
  maxH = Infinity,
): string {
  if (lines.length === 0) return "";
  const size = Math.min(Math.floor(maxH / (lines.length * 1.12)), ...lines.map((l) => fit(l, maxW, maxSize)));
  const lh = size * 1.12;
  const y0 = cy - ((lines.length - 1) * lh) / 2 + size * 0.35;
  return lines.map((l, i) => text(l, cx, y0 + i * lh, size, color)).join("");
}

function renderPb(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const lights = c.icon.lights ?? [];
  const top = lights.find((l) => l.pos === "top");
  const bottom = lights.find((l) => l.pos === "bottom");
  const single = lights.find((l) => l.pos === "single");
  let inner = `<rect x="8" y="8" width="128" height="128" rx="12" fill="url(#face)" stroke="#000" stroke-width="2"/>`;
  const latched = c.icon.latched ? truthy(c.icon.latched, scope) : false;
  if (latched) inner += `<rect x="8" y="8" width="128" height="128" rx="12" fill="#000" opacity=".25"/>`;
  const legendColor = c.icon.legendColor ?? "#e8ecf1";
  if (top || bottom) {
    if (top) inner += bar(top, 18, 14, 108, 30, lightOn(top, scope, opts));
    if (bottom) inner += bar(bottom, 18, 100, 108, 30, lightOn(bottom, scope, opts));
    const cy = top && bottom ? 72 : top ? 92 : 52;
    inner += legendLines(c.icon.legend, 72, cy, legendColor, 108, top && bottom ? 26 : 34, top && bottom ? 52 : 74);
  } else if (single) {
    inner += bar(single, 18, 82, 108, 46, lightOn(single, scope, opts));
    inner += legendLines(c.icon.legend, 72, 46, legendColor, 108, 34);
  } else {
    inner += legendLines(c.icon.legend, 72, 72, legendColor, 108, 36);
  }
  return frame(inner, opts, c.icon.disabled ? truthy(c.icon.disabled, scope) : false);
}

function renderFcuButton(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const l = (c.icon.lights ?? [])[0];
  const on = l ? lightOn(l, scope, opts) : false;
  const col = l ? LIT[l.color] : LIT.green;
  let inner = `<rect x="8" y="8" width="128" height="128" rx="14" fill="#14161a" stroke="#000" stroke-width="2"/>`;
  inner += `<rect x="16" y="16" width="112" height="112" rx="10" fill="url(#face)"/>`;
  // lit bar at the bottom like the real FCU keys
  inner += `<rect x="28" y="98" width="88" height="14" rx="4" fill="${on ? col : DIM_FILL}" ${on ? 'filter="url(#glow)"' : 'stroke="#2a2d33" stroke-width="1.5"'}/>`;
  inner += legendLines(c.icon.legend, 72, 58, c.icon.legendColor ?? "#f1f3f6", 96, 40);
  return frame(inner, opts, c.icon.disabled ? truthy(c.icon.disabled, scope) : false);
}

function renderMaster(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const l = (c.icon.lights ?? [])[0];
  const on = l ? lightOn(l, scope, opts) : false;
  const col = l ? LIT[l.color] : LIT.red;
  let inner = `<rect x="8" y="8" width="128" height="128" rx="14" fill="#14161a" stroke="#000" stroke-width="2"/>`;
  inner += `<rect x="16" y="16" width="112" height="112" rx="12" fill="${on ? col : "#2a1618"}" ${on ? 'filter="url(#glow)"' : ""}/>`;
  inner += legendLines(c.icon.legend, 72, 72, on ? "#0b0c0e" : "#7c4a4d", 96, 28);
  return frame(inner, opts);
}

function renderSwitch(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const pos = c.icon.positions ?? ["OFF", "ON"];
  const idx = Math.max(0, Math.min(pos.length - 1, Math.round(c.icon.position ? evaluate(c.icon.position, scope) : 0)));
  let inner = `<rect x="8" y="8" width="128" height="128" rx="12" fill="#1a1d22" stroke="#000" stroke-width="2"/>`;
  inner += legendLines([c.icon.legend.join(" ")], 72, 26, c.icon.legendColor ?? "#e8ecf1", 116, 20, 22);
  // plate + lever
  const top = 48;
  const bot = 124;
  inner += `<rect x="52" y="${top}" width="40" height="${bot - top}" rx="8" fill="#0b0c0e" stroke="#2c3037" stroke-width="2"/>`;
  const frac = pos.length === 1 ? 0.5 : idx / (pos.length - 1);
  const ly = top + 14 + frac * (bot - top - 28);
  inner += `<line x1="72" y1="${(top + bot) / 2}" x2="72" y2="${ly}" stroke="#aeb5bf" stroke-width="12" stroke-linecap="round"/>`;
  inner += `<circle cx="72" cy="${ly}" r="11" fill="url(#knob)" stroke="#000" stroke-width="2"/>`;
  // position labels
  pos.forEach((p, i) => {
    const f = pos.length === 1 ? 0.5 : i / (pos.length - 1);
    const y = top + 14 + f * (bot - top - 28) + 5;
    inner += text(p, 24, y, fit(p, 34, 14), i === idx ? "#ffffff" : "#6b717b");
  });
  if (c.icon.lights?.length) {
    c.icon.lights.forEach((l, i) => {
      const on = lightOn(l, scope, opts);
      inner += bar(l, 98, 52 + i * 34, 38, 28, on);
    });
  }
  return frame(inner, opts);
}

function renderSelector(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const pos = c.icon.positions ?? [];
  const idx = Math.max(0, Math.min(Math.max(0, pos.length - 1), Math.round(c.icon.position ? evaluate(c.icon.position, scope) : 0)));
  let inner = `<rect x="8" y="8" width="128" height="128" rx="12" fill="#1a1d22" stroke="#000" stroke-width="2"/>`;
  inner += legendLines([c.icon.legend.join(" ")], 72, 24, c.icon.legendColor ?? "#e8ecf1", 116, 20, 22);
  const cx = 72,
    cy = 88,
    r = 24;
  const span = Math.min(260, Math.max(60, (pos.length - 1) * 55));
  const angleOf = (i: number) => (pos.length <= 1 ? 0 : -span / 2 + (span * i) / (pos.length - 1));
  pos.forEach((p, i) => {
    const a = (angleOf(i) * Math.PI) / 180;
    const tx = cx + Math.sin(a) * (r + 17);
    const ty = cy - Math.cos(a) * (r + 17);
    inner += text(p, tx, ty + 4, fit(p, 30, 11), i === idx ? "#ffffff" : "#6b717b");
  });
  const a = (angleOf(idx) * Math.PI) / 180;
  inner += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#knob)" stroke="#000" stroke-width="2"/>`;
  inner += `<line x1="${cx}" y1="${cy}" x2="${cx + Math.sin(a) * (r - 4)}" y2="${cy - Math.cos(a) * (r - 4)}" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`;
  return frame(inner, opts);
}

function valueText(c: ControlDef, scope: Scope): { s: string; managed: boolean; dashes: boolean } {
  const v = c.icon.value;
  if (!v) return { s: "", managed: false, dashes: false };
  const dashes = v.dashes ? truthy(v.dashes, scope) : false;
  const managed = v.managed ? truthy(v.managed, scope) : false;
  const n = evaluate(v.expr, scope);
  const width = Number(/%0?(\d+)/.exec(v.format ?? "")?.[1] ?? 3) || 3;
  const s = dashes ? (v.dashText ?? "-".repeat(width)) : formatValue(n, v.format);
  return { s, managed, dashes };
}

function renderKnob(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const { s, managed } = valueText(c, scope);
  const color = LIT[c.icon.value?.color ?? "amber"];
  const lcd = c.icon.value?.color ? color : LCD;
  let inner = `<rect x="8" y="8" width="128" height="128" rx="12" fill="#14161a" stroke="#000" stroke-width="2"/>`;
  inner += legendLines([c.icon.legend.join(" ")], 72, 28, c.icon.legendColor ?? "#e8ecf1", 112, 24);
  inner += `<rect x="16" y="46" width="112" height="46" rx="6" fill="#050607" stroke="#2a2d33" stroke-width="2"/>`;
  const size = fit(s, 100, 40);
  inner += text(s, 72, 82 - (40 - size) * 0.15, size, lcd, "", MONO);
  if (managed) inner += `<circle cx="116" cy="54" r="5" fill="${lcd}" filter="url(#glow)"/>`;
  if (c.icon.value?.unit) inner += text(c.icon.value.unit, 72, 108, 14, "#8b929c");
  // knob graphic
  inner += `<circle cx="72" cy="122" r="0" fill="none"/>`;
  inner += `<rect x="40" y="114" width="64" height="14" rx="7" fill="url(#knob)" stroke="#000" stroke-width="1.5"/>`;
  return frame(inner, opts);
}

function renderReadout(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const { s } = valueText(c, scope);
  let inner = `<rect x="8" y="8" width="128" height="128" rx="12" fill="#14161a" stroke="#000" stroke-width="2"/>`;
  inner += legendLines(c.icon.legend, 72, 30, c.icon.legendColor ?? "#e8ecf1", 112, 22);
  const size = fit(s, 112, 44);
  inner += text(s, 72, 92, size, LIT[c.icon.value?.color ?? "green"], "", MONO);
  if (c.icon.value?.unit) inner += text(c.icon.value.unit, 72, 120, 14, "#8b929c");
  return frame(inner, opts);
}

function renderNav(c: ControlDef, _scope: Scope, opts: RenderOpts): string {
  let inner = `<rect x="8" y="8" width="128" height="128" rx="14" fill="#0f2a44" stroke="#2ea8ff" stroke-width="3"/>`;
  inner += legendLines(c.icon.legend, 72, 72, "#d8ecff", 108, 30);
  return frame(inner, opts);
}

export function renderControlIcon(c: ControlDef, scope: Scope, opts: RenderOpts = {}): string {
  if (opts.dial) return renderDial(c, scope, opts);
  switch (c.icon.kind) {
    case "pb":
      return renderPb(c, scope, opts);
    case "fcu-button":
      return renderFcuButton(c, scope, opts);
    case "master":
      return renderMaster(c, scope, opts);
    case "switch":
      return renderSwitch(c, scope, opts);
    case "selector":
      return renderSelector(c, scope, opts);
    case "fcu-knob":
    case "baro-knob":
      return renderKnob(c, scope, opts);
    case "readout":
      return renderReadout(c, scope, opts);
    case "nav":
      return renderNav(c, scope, opts);
  }
}

/** Icon for a slot with no control assigned. */
export function renderEmpty(label: string, opts: RenderOpts = {}): string {
  const inner =
    `<rect x="8" y="8" width="128" height="128" rx="12" fill="none" stroke="#2a2d33" stroke-width="3" stroke-dasharray="8 6"/>` +
    legendLines(label ? [label] : [], 72, 72, "#4a4f57", 108, 22);
  return frame(inner, opts);
}

/** Icon when the control id is unknown (catalog problem). */
export function renderMissing(id: string, opts: RenderOpts = {}): string {
  const inner =
    `<rect x="8" y="8" width="128" height="128" rx="12" fill="#2a1010" stroke="#ff3232" stroke-width="3"/>` +
    legendLines(["?", id.split(".").slice(-1)[0] ?? id], 72, 72, "#ff9a9a", 108, 30);
  return frame(inner, opts);
}

/** Collect the L:/A: variable names a control needs (for sim subscription). */
export function varsOfControl(c: ControlDef): { alias: string; name: string; unit?: string }[] {
  return Object.entries(c.vars).map(([alias, v]) =>
    typeof v === "string" ? { alias, name: v } : { alias, name: v.name, unit: v.unit },
  );
}

// ---------------------------------------------------------------------------
// Dial (D200X knob display) icons: 126 x 140 canvas, big numbers, no extra chrome.
// ---------------------------------------------------------------------------

const DW = 126;
const DH = 140;

function dialFrame(inner: string, opts: RenderOpts): string {
  const offline = opts.offline
    ? `<rect width="${DW}" height="${DH}" fill="#000" opacity=".45"/><circle cx="112" cy="12" r="5" fill="#ff3232"/>`
    : "";
  const pressed = opts.pressed
    ? `<rect x="2" y="2" width="${DW - 4}" height="${DH - 4}" rx="10" fill="none" stroke="#fff" stroke-width="3" opacity=".8"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${DW} ${DH}" width="${DW}" height="${DH}">${defs()}<rect width="${DW}" height="${DH}" fill="#0d0f12"/>${inner}${pressed}${offline}</svg>`;
}

function renderDial(c: ControlDef, scope: Scope, opts: RenderOpts): string {
  const k = c.icon.kind;
  if (k === "fcu-knob" || k === "baro-knob" || k === "readout") {
    const { s, managed } = valueText(c, scope);
    const col = LIT[c.icon.value?.color ?? (k === "readout" ? "green" : "amber")];
    const lcd = c.icon.value?.color || k === "readout" ? col : LCD;
    let inner = `<rect x="3" y="3" width="${DW - 6}" height="${DH - 6}" rx="10" fill="#14161a" stroke="#000" stroke-width="2"/>`;
    inner += legendLines([c.icon.legend.join(" ")], DW / 2, 21, c.icon.legendColor ?? "#e8ecf1", 112, 20, 22);
    inner += `<rect x="8" y="36" width="${DW - 16}" height="78" rx="8" fill="#050607" stroke="#2a2d33" stroke-width="2"/>`;
    const size = Math.min(60, Math.floor(106 / (Math.max(1, s.length) * 0.6)));
    inner += text(s, DW / 2, 75 + size * 0.36, size, lcd, "", MONO);
    if (managed) inner += `<circle cx="${DW - 20}" cy="49" r="6" fill="${lcd}" filter="url(#glow)"/>`;
    if (c.icon.value?.unit) inner += text(c.icon.value.unit, DW / 2, 132, 13, "#8b929c");
    return dialFrame(inner, opts);
  }
  // any other control kind on a dial slot: centre the square icon
  const square = renderControlIcon(c, scope, { ...opts, dial: false });
  return dialFrame(
    `<svg x="0" y="7" width="${DW}" height="${DW}" viewBox="0 0 ${W} ${W}">${square.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</svg>`,
    { ...opts, pressed: false, offline: opts.offline },
  );
}
