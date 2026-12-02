import { parseVar, varsOfControl, type Action, type ControlDef, type Scope } from "@a32nx-d200x/shared";
import type { AppState } from "./store";

export const val = (e: Event) => (e.target as HTMLInputElement).value;
export const checked = (e: Event) => (e.target as HTMLInputElement).checked;

export function fmtUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? h + "h " : ""}${m}m ${s % 60}s`;
}

export function fmtAge(ts: number, now = Date.now()): string {
  if (!ts) return "never";
  const d = Math.max(0, now - ts);
  if (d < 1500) return "now";
  if (d < 60000) return `${Math.round(d / 1000)}s`;
  return `${Math.round(d / 60000)}m`;
}

export function fmtTime(ts: number): string {
  return new Date(ts).toISOString().slice(11, 23);
}

export function describeAction(a: unknown): string {
  const x = a as Action;
  if (!x || typeof x !== "object") return String(a);
  switch (x.type) {
    case "event":
      return `event ${x.name}${x.param !== undefined ? `(${[x.param, ...(x.params ?? [])].join(", ")})` : ""}`;
    case "lvar":
      return x.op === "set" ? `set ${x.name} = ${x.value}` : `toggle ${x.name}`;
    case "calc":
      return `calc ${x.code}`;
    case "sequence":
      return `sequence[${x.steps.length}]`;
    case "if":
      return `if ${x.cond}`;
    case "page":
      return `page ${x.op}${x.page ? " " + x.page : ""}`;
  }
  return JSON.stringify(a);
}

export function download(name: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
}

/** alias -> live value for a control. */
export function scopeOf(c: ControlDef, s: AppState): Scope {
  const sc: Scope = {};
  for (const v of varsOfControl(c)) sc[v.alias] = s.vars[parseVar({ name: v.name, unit: v.unit }).key]?.value ?? null;
  return sc;
}

export const varKey = (name: string, unit?: string) => parseVar({ name, unit }).key;

/** Synthetic control for navigation entries that are not in the catalog (nav.next, nav.goto.x, ...). */
export function navDef(id: string): ControlDef {
  const last = id.split(".").slice(1).join(".");
  const legend =
    id === "nav.next" ? ["NEXT", ">>"] : id === "nav.prev" ? ["<<", "PREV"] : id === "nav.menu" ? ["MENU"] : [last.replace(/^goto\./, "").slice(0, 8).toUpperCase()];
  return {
    id,
    panel: "Navigation",
    label: id,
    input: "both",
    vars: {},
    icon: { kind: "nav", legend },
    inputs: {},
    confidence: "tested",
  };
}

export const ACTION_KINDS: Array<keyof NonNullable<ControlDef["inputs"]>> = [
  "press",
  "release",
  "cw",
  "ccw",
  "holdCw",
  "holdCcw",
  "push",
  "pull",
  "long",
];

/** Split on commas that are not inside parentheses (so min(a,b) stays one expression). */
export function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter((x) => x !== "");
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
