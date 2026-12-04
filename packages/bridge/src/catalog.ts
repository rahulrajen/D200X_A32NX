import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateControl, type Action, type ControlDef, type Layout } from "@a32nx-d200x/shared";
import type { Logger } from "./logger.js";

export interface CatalogEntry {
  control: ControlDef;
  /** Where it came from: "default" (shipped catalog) or "user" (data/controls). */
  source: "default" | "user";
  file: string;
}

export interface Catalog {
  controls: Map<string, CatalogEntry>;
  problems: string[];
}

const PANEL_PRIORITY = [
  "Glareshield / FCU",
  "Glareshield / EFIS",
  "Glareshield",
  "Overhead",
  "Pedestal / ECAM",
  "Pedestal",
  "Instrument",
];

export function panelRank(panel: string): number {
  const i = PANEL_PRIORITY.findIndex((p) => panel.startsWith(p));
  return i < 0 ? PANEL_PRIORITY.length : i;
}

function readControlsFile(path: string, source: "default" | "user", out: Catalog, log: Logger) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    out.problems.push(`${path}: cannot parse JSON (${(e as Error).message})`);
    log.error("catalog", `Cannot parse ${path}: ${(e as Error).message}`);
    return;
  }
  const arr = Array.isArray(data) ? data : [data];
  for (const raw of arr) {
    const c = raw as ControlDef;
    const probs = validateControl(c);
    if (probs.length) {
      out.problems.push(...probs.map((p) => `${path}: ${p}`));
      // keep going: a control with problems may still be partially useful, but skip if unusable
      if (!c?.id || !c.icon || !c.vars) continue;
    }
    c.inputs ??= {};
    c.vars ??= {};
    const prev = out.controls.get(c.id);
    if (prev && prev.source === source)
      out.problems.push(`${path}: duplicate id '${c.id}' (also in ${prev.file}); later definition wins`);
    out.controls.set(c.id, { control: c, source, file: path });
  }
}

/** Load default catalog + user overrides. User controls replace defaults with the same id. */
export function loadCatalog(catalogDir: string, dataDir: string, log: Logger): Catalog {
  const out: Catalog = { controls: new Map(), problems: [] };
  const load = (dir: string, source: "default" | "user") => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort())
      readControlsFile(join(dir, f), source, out, log);
  };
  load(join(catalogDir, "controls"), "default");
  load(join(dataDir, "controls"), "user");
  // controls confirmed on a live sim (scripts/mark-tested.mjs) are shown as "tested"
  const vp = join(catalogDir, "verified.json");
  if (existsSync(vp)) {
    try {
      const verified = JSON.parse(readFileSync(vp, "utf8")) as Record<string, { date: string; evidence?: string }>;
      for (const [id, v] of Object.entries(verified)) {
        const e = out.controls.get(id);
        if (e && e.source === "default") {
          e.control.confidence = "tested";
          e.control.notes = `${e.control.notes ?? ""}${e.control.notes ? " " : ""}[Verified on a live sim ${v.date}${v.evidence ? ": " + v.evidence : ""}]`;
        }
      }
    } catch (e) {
      log.warn("catalog", `verified.json unreadable: ${(e as Error).message}`);
    }
  }
  log.info("catalog", `Loaded ${out.controls.size} controls (${out.problems.length} problem(s))`);
  for (const p of out.problems) log.warn("catalog", p);
  return out;
}

export function saveUserControl(dataDir: string, control: ControlDef, file = "user.json"): string {
  const dir = join(dataDir, "controls");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, file);
  let arr: ControlDef[] = [];
  if (existsSync(path)) {
    try {
      arr = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      arr = [];
    }
  }
  const i = arr.findIndex((c) => c.id === control.id);
  if (i >= 0) arr[i] = control;
  else arr.push(control);
  writeFileSync(path, JSON.stringify(arr, null, 2));
  return path;
}

/** Remove a user override/definition (restores the default if one exists). */
export function deleteUserControl(dataDir: string, id: string): boolean {
  const dir = join(dataDir, "controls");
  if (!existsSync(dir)) return false;
  let removed = false;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const path = join(dir, f);
    try {
      const arr = JSON.parse(readFileSync(path, "utf8")) as ControlDef[];
      const next = arr.filter((c) => c.id !== id);
      if (next.length !== arr.length) {
        writeFileSync(path, JSON.stringify(next, null, 2));
        removed = true;
      }
    } catch {
      /* ignore broken file */
    }
  }
  return removed;
}

/** Structural check for a layout; returns an error message or null. */
export function layoutProblem(l: unknown): string | null {
  const x = l as Layout;
  if (!x || typeof x !== "object") return "layout is not an object";
  if (!Array.isArray(x.pages) || x.pages.length === 0) return "layout has no pages";
  const ids = new Set<string>();
  for (const p of x.pages) {
    if (!p || typeof p.id !== "string" || !p.id) return "a page has no id";
    if (ids.has(p.id)) return `duplicate page id '${p.id}'`;
    ids.add(p.id);
    if (!p.slots || typeof p.slots !== "object") return `page '${p.id}' has no slots object`;
    for (const v of Object.values(p.slots)) if (typeof v !== "string") return `page '${p.id}' has a non-string control id`;
  }
  if (typeof x.startPage !== "string" || !ids.has(x.startPage)) x.startPage = x.pages[0].id;
  if (typeof x.name !== "string") x.name = "custom";
  x.version = 1;
  return null;
}

export function loadLayout(dataDir: string, catalogDir: string): Layout | null {
  for (const p of [join(dataDir, "layout.json"), join(catalogDir, "layouts", "default.json")]) {
    if (existsSync(p)) {
      try {
        const l = JSON.parse(readFileSync(p, "utf8")) as Layout;
        const prob = layoutProblem(l);
        if (!prob) return l;
        console.warn(`Ignoring invalid layout ${p}: ${prob}`);
      } catch {
        /* fall through to auto */
      }
    }
  }
  return null;
}

export function saveLayout(dataDir: string, layout: Layout): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, "layout.json"), JSON.stringify(layout, null, 2));
}

// ---------------------------------------------------------------------------
// Built-in navigation controls
// ---------------------------------------------------------------------------

const NAV_VARS = {};

export function navControl(id: string, label: string, legend: string[], action: Action): ControlDef {
  return {
    id,
    panel: "Navigation",
    label,
    input: "both",
    vars: NAV_VARS,
    icon: { kind: "nav", legend },
    inputs: { press: [action] },
    confidence: "tested",
    tags: ["nav"],
  };
}

export const NAV_NEXT = navControl("nav.next", "Next page", ["NEXT", ">>"], { type: "page", op: "next" });
export const NAV_PREV = navControl("nav.prev", "Previous page", ["<<", "PREV"], { type: "page", op: "prev" });
export const NAV_MENU = navControl("nav.menu", "Menu", ["MENU"], { type: "page", op: "goto", page: "menu" });
