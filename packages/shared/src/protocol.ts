/**
 * Wire protocol between the bridge and its clients.
 *
 *   Studio plugin  <--ws /plugin-->  bridge  <--ws /gui-->  web GUI
 *
 * All messages are JSON objects with a `type` discriminator.
 */
import type { Layout, LogEntry, SimStatus, SlotInfo, VarSnapshot } from "./schema.js";

// ---- plugin -> bridge ------------------------------------------------------

export type DeviceInput =
  | { kind: "keydown" }
  | { kind: "keyup" }
  | { kind: "dialdown" }
  | { kind: "dialup" }
  | { kind: "rotate"; dir: "left" | "right"; held: boolean };

export type PluginToBridge =
  | { type: "hello"; version: string; studio?: string }
  /** An action instance appeared / changed on the device. */
  | { type: "slot"; slot: SlotInfo }
  /** An action instance was removed. */
  | { type: "slot-removed"; context: string }
  | { type: "input"; context: string; input: DeviceInput }
  /** Plugin-side diagnostics (shown in the GUI log). */
  | { type: "log"; level: LogEntry["level"]; msg: string; data?: unknown };

// ---- bridge -> plugin ------------------------------------------------------

export type BridgeToPlugin =
  | { type: "welcome"; controls: { id: string; label: string; panel: string; input: string }[] }
  /** Set a key/dial icon. `svg` is rasterised to PNG by the plugin. */
  | { type: "icon"; context: string; svg: string; text?: string }
  /** Store a setting on an action instance (Studio persists it). */
  | { type: "settings"; context: string; settings: Record<string, unknown> }
  | { type: "toast"; msg: string }
  | { type: "alert"; context: string };

// ---- gui <-> bridge --------------------------------------------------------

export interface BridgeState {
  sim: { status: SimStatus; detail?: string };
  plugin: { connected: boolean; version?: string; lastSeen?: number };
  page: string;
  layoutName: string;
  slots: SlotInfo[];
  stats: {
    varsSubscribed: number;
    varsReceived: number;
    eventsSent: number;
    inputsReceived: number;
    iconsSent: number;
    uptimeMs: number;
  };
  mockMode: boolean;
}

export type GuiToBridge =
  | { type: "get-state" }
  | { type: "set-page"; page: string }
  | { type: "save-layout"; layout: Layout }
  | { type: "save-control"; file: string; control: unknown }
  | { type: "delete-control"; id: string }
  | { type: "set-var"; name: string; value: number }
  /** Manually fire an action definition (test button in the GUI). */
  | { type: "fire-action"; action: unknown; /** Run with this control's variables so expression parameters resolve like a real key press. */ control?: string }
  | { type: "simulate-input"; slot: string; input: DeviceInput }
  | { type: "watch-var"; name: string; unit?: string }
  | { type: "unwatch-var"; name: string }
  | { type: "clear-log" }
  | { type: "set-sim"; mode: "auto" | "mock" | "simconnect" }
  | { type: "save-settings"; settings: Record<string, unknown> }
  | { type: "watch-all" }
  | { type: "reset-layout" }
  /** Re-assign a slot's fixed control inside Studio's stored settings (via plugin). */
  | { type: "assign-slot"; slot: string; controlId: string | null };

export type BridgeToGui =
  | { type: "state"; state: BridgeState }
  | { type: "vars"; vars: VarSnapshot; full: boolean }
  | { type: "log"; entry: LogEntry }
  | { type: "log-history"; entries: LogEntry[] }
  | { type: "catalog"; controls: unknown[]; problems: string[] }
  | { type: "layout"; layout: Layout }
  /** Rendered icon for a slot (so GUI mirrors the device). */
  | { type: "icon"; slot: string; svg: string; controlId: string | null }
  | { type: "event-sent"; ts: number; action: unknown; ok: boolean; error?: string };

export const DEFAULT_PORT = 7878;
