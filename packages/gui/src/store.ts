import { useEffect, useState } from "preact/hooks";
import type { BridgeState, ControlDef, Layout, LogEntry } from "@a32nx-d200x/shared";

export interface CatalogEntry {
  control: ControlDef;
  source: "default" | "user";
  file: string;
}

export interface EventRec {
  ts: number;
  action: unknown;
  ok: boolean;
  error?: string;
}

export interface VarInfo {
  value: number | null;
  ts: number;
  /** last time the value actually changed (client clock) */
  changedAt: number;
}

export interface AppState {
  connected: boolean;
  everConnected: boolean;
  bridge: BridgeState | null;
  controls: CatalogEntry[];
  problems: string[];
  layout: Layout | null;
  logs: LogEntry[];
  vars: Record<string, VarInfo>;
  history: Record<string, number[]>;
  icons: Record<string, { svg: string; controlId: string | null }>;
  events: EventRec[];
}

const initial: AppState = {
  connected: false,
  everConnected: false,
  bridge: null,
  controls: [],
  problems: [],
  layout: null,
  logs: [],
  vars: {},
  history: {},
  icons: {},
  events: [],
};

let state: AppState = initial;
const listeners = new Set<() => void>();
let scheduled = false;

export const getState = () => state;

/** Update state; notifications are coalesced per animation frame. */
export function update(fn: (s: AppState) => Partial<AppState>): void {
  state = { ...state, ...fn(state) };
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    listeners.forEach((l) => l());
  };
  // rAF is paused in hidden tabs; fall back to a timer so state never goes stale
  if (document.hidden) setTimeout(run, 50);
  else requestAnimationFrame(run);
}

export function useStore<T>(sel: (s: AppState) => T): T {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return sel(state);
}

export const controlMap = (s: AppState): Map<string, CatalogEntry> => {
  const m = new Map<string, CatalogEntry>();
  for (const e of s.controls) m.set(e.control.id, e);
  return m;
};
