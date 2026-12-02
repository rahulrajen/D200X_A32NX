import { EventEmitter } from "node:events";
import {
  evaluate,
  parseVar,
  renderControlIcon,
  renderEmpty,
  renderMissing,
  varsOfControl,
  type Action,
  type BridgeState,
  type ControlDef,
  type DeviceInput,
  type Layout,
  type ParsedVar,
  type Scope,
  type SimStatus,
  type SlotInfo,
  type VarSnapshot,
} from "@a32nx-d200x/shared";
import type { Catalog } from "./catalog.js";
import { NAV_MENU, NAV_NEXT, NAV_PREV } from "./catalog.js";
import { buildAutoLayout } from "./autolayout.js";
import type { Logger } from "./logger.js";
import type { SimAdapter } from "./sim/types.js";

export interface Settings {
  /** Max gap between two presses to count as double-press (= pull). */
  doublePressMs: number;
  /** Hold time for `long` actions. */
  longPressMs: number;
  /** key id numbering: is `key` "col_row" (row-major ordering) or "row_col"? */
  keyOrder: "row-major" | "col-major";
  /** Flash period for flashing lights. */
  flashMs: number;
  /** Icon size hint sent to Studio in px. */
  iconSize: number;
}

export const DEFAULT_SETTINGS: Settings = {
  doublePressMs: 300,
  longPressMs: 700,
  keyOrder: "row-major",
  flashMs: 500,
  iconSize: 196,
};

interface SlotRuntime {
  isDown: boolean;
  longFired: boolean;
  longTimer: NodeJS.Timeout | null;
  clickTimer: NodeJS.Timeout | null;
  lastSvg: string;
  /** Control that received the key-down; key-up / timers act on this one even if the page changed. */
  downControl: ControlDef | null;
  pressFired: boolean;
  rotated: boolean;
  controlId: string | null;
  varKeys: Set<string>;
  dirty: boolean;
}

export interface EventRecord {
  ts: number;
  action: Action;
  control?: string;
  ok: boolean;
  error?: string;
}

const numsOf = (id: string): number[] => (id.match(/\d+/g) ?? []).map(Number);

export class Engine extends EventEmitter {
  private sim: SimAdapter;
  private readonly slots = new Map<string, SlotInfo>();
  private readonly rt = new Map<string, SlotRuntime>();
  private readonly vars = new Map<string, { value: number | null; ts: number }>();
  private readonly subscribed = new Set<string>();
  private readonly guiWatched = new Map<string, ParsedVar>();
  private index = new Map<string, ControlDef>();
  private layout: Layout;
  private layoutMode: "auto" | "custom";
  private currentPage = "";
  private flashOn = true;
  private flashTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private varDelta: VarSnapshot = {};
  private varTimer: NodeJS.Timeout | null = null;
  private started = Date.now();
  private pluginState: BridgeState["plugin"] = { connected: false };
  private simStatus: { status: SimStatus; detail?: string };
  readonly stats = { varsReceived: 0, eventsSent: 0, inputsReceived: 0, iconsSent: 0 };
  private readonly onSimVar = (key: string, value: number) => this.onVar(key, value);
  private readonly onSimStatus = (status: SimStatus, detail?: string) => {
    this.simStatus = { status, detail };
    this.log.info("sim", `Status: ${status}${detail ? ` (${detail})` : ""}`);
    this.markAllDirty();
    this.emitState();
  };

  constructor(
    private readonly log: Logger,
    sim: SimAdapter,
    private catalog: Catalog,
    layout: Layout | null,
    public settings: Settings,
  ) {
    super();
    this.sim = sim;
    this.simStatus = sim.getStatus();
    this.layoutMode = layout ? "custom" : "auto";
    this.layout = layout ?? { version: 1, name: "auto", pages: [], startPage: "" };
    this.rebuildIndex();
    this.regenerateAutoLayout();
    this.currentPage = this.layout.startPage || this.layout.pages[0]?.id || "";
    this.attachSim(sim);
  }

  // ------------------------------------------------------------------ setup

  private attachSim(sim: SimAdapter) {
    sim.on("var", this.onSimVar);
    sim.on("status", this.onSimStatus);
    this.simStatus = sim.getStatus();
  }

  start() {
    this.sim.start();
    this.flashTimer = setInterval(() => {
      this.flashOn = !this.flashOn;
      for (const [ctx, r] of this.rt) {
        const c = r.controlId ? this.index.get(r.controlId) : undefined;
        if (c?.icon.lights?.some((l) => l.flash)) {
          r.dirty = true;
          void ctx;
        }
      }
      this.scheduleFlush();
    }, this.settings.flashMs);
    this.resubscribeAll();
  }

  stop() {
    if (this.flashTimer) clearInterval(this.flashTimer);
    this.sim.stop();
  }

  /** Swap the simulator backend at runtime (GUI: mock <-> real). */
  switchSim(next: SimAdapter) {
    this.sim.off("var", this.onSimVar);
    this.sim.off("status", this.onSimStatus);
    this.sim.stop();
    this.subscribed.clear();
    this.vars.clear();
    this.sim = next;
    this.attachSim(next);
    next.start();
    this.resubscribeAll();
    this.markAllDirty();
    this.emitState();
  }

  simDiagnostics(): unknown {
    return this.sim.diagnostics?.();
  }

  get simName() {
    return this.sim.name;
  }

  setCatalog(catalog: Catalog) {
    this.catalog = catalog;
    this.rebuildIndex();
    this.regenerateAutoLayout();
    this.resubscribeAll();
    this.markAllDirty();
    this.emit("catalog");
    this.emitState();
  }

  private rebuildIndex() {
    this.index = new Map();
    for (const [id, e] of this.catalog.controls) this.index.set(id, e.control);
    for (const n of [NAV_NEXT, NAV_PREV, NAV_MENU]) this.index.set(n.id, n);
  }

  getControl(id: string) {
    return this.index.get(id);
  }
  allControls(): ControlDef[] {
    return [...this.catalog.controls.values()].map((e) => e.control);
  }
  getCatalog() {
    return this.catalog;
  }
  getLayout() {
    return this.layout;
  }
  getLayoutMode() {
    return this.layoutMode;
  }

  setLayout(layout: Layout) {
    this.layout = layout;
    this.layoutMode = "custom";
    if (!layout.pages.some((p) => p.id === this.currentPage)) this.currentPage = layout.startPage || layout.pages[0]?.id || "";
    this.resubscribeAll();
    this.markAllDirty();
    this.emit("layout", this.layout);
    this.emitState();
  }

  /** Switch back to auto-generated layout. */
  resetLayoutToAuto() {
    this.layoutMode = "auto";
    this.regenerateAutoLayout();
    this.currentPage = this.layout.startPage || this.layout.pages[0]?.id || "";
    this.resubscribeAll();
    this.markAllDirty();
    this.emit("layout", this.layout);
    this.emitState();
  }

  private regenerateAutoLayout() {
    if (this.layoutMode !== "auto") return;
    const keys = this.sortedSlots("Keypad").length || 14;
    const dials = this.sortedSlots("Encoder").length || 3;
    const { layout, navControls } = buildAutoLayout(this.allControls(), keys, dials);
    for (const n of navControls) this.index.set(n.id, n);
    this.layout = layout;
    if (!layout.pages.some((p) => p.id === this.currentPage)) this.currentPage = layout.startPage || layout.pages[0]?.id || "";
  }

  // ------------------------------------------------------------------ slots

  private sortedSlots(controller: SlotInfo["controller"]): SlotInfo[] {
    const rowMajor = this.settings.keyOrder === "row-major";
    // Studio profiles can have several pages whose keys all report the same key ids. Only the
    // visible (active) ones take part in ordinal numbering, otherwise ordinals would double up.
    const same = [...this.slots.values()].filter((s) => s.controller === controller);
    const active = same.filter((s) => s.active !== false);
    return (active.length ? active : same)
      .slice()
      .sort((a, b) => {
        const na = numsOf(a.id);
        const nb = numsOf(b.id);
        if (controller === "Keypad" && na.length >= 2 && nb.length >= 2) {
          // key id "col_row": row-major => compare row first
          return rowMajor ? na[1] - nb[1] || na[0] - nb[0] : na[0] - nb[0] || na[1] - nb[1];
        }
        for (let i = 0; i < Math.max(na.length, nb.length); i++) {
          const d = (na[i] ?? 0) - (nb[i] ?? 0);
          if (d) return d;
        }
        return a.id.localeCompare(b.id);
      });
  }

  private ordinalOf(slot: SlotInfo): number {
    return this.sortedSlots(slot.controller).findIndex((s) => s.context === slot.context);
  }

  registerSlot(info: SlotInfo) {
    const existed = this.slots.has(info.context);
    const prev = this.slots.get(info.context);
    this.slots.set(info.context, { ...info, fixedControl: info.fixedControl });
    void prev;
    const existing = this.rt.get(info.context);
    if (existing) existing.lastSvg = "";
    if (!this.rt.has(info.context))
      this.rt.set(info.context, {
        isDown: false,
        longFired: false,
        longTimer: null,
        clickTimer: null,
        downControl: null,
        pressFired: false,
        rotated: false,
        lastSvg: "",
        controlId: null,
        varKeys: new Set(),
        dirty: true,
      });
    if (!existed) this.log.info("slot", `Slot added: ${info.id} (${info.controller}) key='${info.rawKey ?? ""}'`);
    this.regenerateAutoLayout();
    this.resubscribeAll();
    this.markAllDirty();
    this.emitState();
  }

  removeSlot(context: string) {
    const s = this.slots.get(context);
    if (!s) return;
    this.slots.delete(context);
    const r = this.rt.get(context);
    if (r?.longTimer) clearTimeout(r.longTimer);
    if (r?.clickTimer) clearTimeout(r.clickTimer);
    this.rt.delete(context);
    this.log.info("slot", `Slot removed: ${s.id}`);
    this.regenerateAutoLayout();
    this.markAllDirty();
    this.emitState();
  }

  clearSlots() {
    for (const r of this.rt.values()) {
      if (r.longTimer) clearTimeout(r.longTimer);
      if (r.clickTimer) clearTimeout(r.clickTimer);
    }
    this.slots.clear();
    this.rt.clear();
    this.regenerateAutoLayout();
    this.emitState();
  }

  slotById(id: string): SlotInfo | undefined {
    return [...this.slots.values()].find((s) => s.id === id);
  }

  setSlotFixedControl(context: string, controlId: string | undefined) {
    const s = this.slots.get(context);
    if (!s) return;
    s.fixedControl = controlId || undefined;
    this.resubscribeAll();
    this.markAllDirty();
    this.emitState();
  }

  /** Which control is shown on this slot right now? */
  resolve(slot: SlotInfo): string | null {
    if (slot.fixedControl && this.index.has(slot.fixedControl)) return slot.fixedControl;
    const page = this.layout.pages.find((p) => p.id === this.currentPage);
    if (!page) return null;
    const ord = this.ordinalOf(slot);
    const ref = slot.controller === "Keypad" ? `key:${ord}` : `dial:${ord}`;
    return page.slots[slot.id] ?? page.slots[ref] ?? null;
  }

  // ------------------------------------------------------------------ pages

  getPage() {
    return this.currentPage;
  }

  goPage(id: string) {
    if (!this.layout.pages.some((p) => p.id === id)) {
      this.log.warn("page", `Unknown page '${id}'`);
      return;
    }
    this.currentPage = id;
    this.log.info("page", `Page -> ${id}`);
    this.resubscribeAll();
    this.markAllDirty(true);
    // Safety net: after a burst of page changes, re-send every icon once things have settled so
    // the device can never be left showing a stale image.
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      this.markAllDirty(true);
    }, 700);
    this.emitState();
  }

  private resyncTimer: NodeJS.Timeout | null = null;

  private stepPage(delta: number) {
    const pages = this.layout.pages;
    if (!pages.length) return;
    const i = Math.max(0, pages.findIndex((p) => p.id === this.currentPage));
    this.goPage(pages[(i + delta + pages.length) % pages.length].id);
  }

  // ------------------------------------------------------------------ vars

  private resubscribeAll() {
    const need = new Map<string, ParsedVar>();
    const add = (c: ControlDef | undefined) => {
      if (!c) return;
      for (const v of varsOfControl(c)) {
        const p = parseVar({ name: v.name, unit: v.unit });
        need.set(p.key, p);
      }
    };
    for (const slot of this.slots.values()) add(this.index.get(this.resolve(slot) ?? ""));
    for (const [, p] of this.guiWatched) need.set(p.key, p);
    for (const [key, p] of need) {
      if (!this.subscribed.has(key)) {
        this.subscribed.add(key);
        this.sim.subscribe(p);
      }
    }
  }

  /** Subscribe every variable of every catalog control (GUI "watch all"). */
  subscribeEverything() {
    let n = 0;
    for (const c of this.index.values())
      for (const v of varsOfControl(c)) {
        const p = parseVar({ name: v.name, unit: v.unit });
        if (!this.subscribed.has(p.key)) {
          this.subscribed.add(p.key);
          this.sim.subscribe(p);
          n++;
        }
      }
    this.log.info("vars", `Subscribed to ${n} additional variables (watch-all)`);
    this.emitState();
  }

  watchVar(name: string, unit?: string) {
    const p = parseVar({ name, unit });
    this.guiWatched.set(p.key, p);
    if (!this.subscribed.has(p.key)) {
      this.subscribed.add(p.key);
      this.sim.subscribe(p);
    }
    const cur = this.vars.get(p.key);
    if (cur) this.queueVar(p.key, cur.value, cur.ts);
    this.emitState();
  }

  unwatchVar(name: string) {
    const p = parseVar(name);
    this.guiWatched.delete(p.key);
  }

  private onVar(key: string, value: number) {
    const ts = Date.now();
    this.vars.set(key, { value, ts });
    this.stats.varsReceived++;
    this.queueVar(key, value, ts);
    let any = false;
    for (const r of this.rt.values())
      if (r.varKeys.has(key)) {
        r.dirty = true;
        any = true;
      }
    if (any) this.scheduleFlush();
  }

  private queueVar(key: string, value: number | null, ts: number) {
    this.varDelta[key] = { value, ts };
    if (!this.varTimer)
      this.varTimer = setTimeout(() => {
        this.varTimer = null;
        const d = this.varDelta;
        this.varDelta = {};
        this.emit("vars", d, false);
      }, 40);
  }

  snapshotVars(): VarSnapshot {
    const out: VarSnapshot = {};
    for (const [k, v] of this.vars) out[k] = { ...v };
    for (const k of this.subscribed) if (!(k in out)) out[k] = { value: null, ts: 0 };
    return out;
  }

  private scopeFor(c: ControlDef): Scope {
    const scope: Scope = {};
    for (const v of varsOfControl(c)) scope[v.alias] = this.vars.get(parseVar({ name: v.name, unit: v.unit }).key)?.value ?? null;
    return scope;
  }

  // ------------------------------------------------------------------ rendering

  private markAllDirty(force = false) {
    for (const r of this.rt.values()) {
      r.dirty = true;
      if (force) r.lastSvg = "";
    }
    this.scheduleFlush();
  }

  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, 25);
  }

  private flush() {
    const offline = this.simStatus.status !== "connected" && this.simStatus.status !== "mock";
    for (const [ctx, r] of this.rt) {
      if (!r.dirty) continue;
      r.dirty = false;
      const slot = this.slots.get(ctx);
      if (!slot) continue;
      const cid = this.resolve(slot);
      const control = cid ? this.index.get(cid) : undefined;
      r.controlId = cid;
      slot.controlId = cid;
      r.varKeys = new Set(control ? varsOfControl(control).map((v) => parseVar({ name: v.name, unit: v.unit }).key) : []);
      let svg: string;
      try {
        if (!cid) svg = renderEmpty("", { offline });
        else if (!control) svg = renderMissing(cid, { offline });
        else
          svg = renderControlIcon(control, this.scopeFor(control), {
            flashOn: this.flashOn,
            offline: offline && control.icon.kind !== "nav",
            dial: slot.controller === "Encoder",
          });
      } catch (e) {
        this.log.error("render", `Icon render failed for ${cid}: ${(e as Error).message}`);
        svg = renderMissing(cid ?? "?", { offline });
      }
      if (svg === r.lastSvg) continue;
      r.lastSvg = svg;
      this.stats.iconsSent++;
      this.emit("icon", slot, svg, cid);
    }
  }

  /** Render an icon for any control id with the current state (GUI previews). */
  previewIcon(controlId: string, scopeOverride?: Scope): string | null {
    const c = this.index.get(controlId);
    if (!c) return null;
    return renderControlIcon(c, scopeOverride ?? this.scopeFor(c), { flashOn: this.flashOn });
  }

  // ------------------------------------------------------------------ input

  handleInput(context: string, input: DeviceInput) {
    const slot = this.slots.get(context);
    if (!slot) {
      this.log.warn("input", `Input for unknown slot context ${context}`);
      return;
    }
    this.stats.inputsReceived++;
    const cid = this.resolve(slot);
    const control = cid ? this.index.get(cid) : undefined;
    this.log.info("input", `${slot.id} ${input.kind}${input.kind === "rotate" ? ":" + input.dir + (input.held ? "+held" : "") : ""} -> ${cid ?? "(empty)"}`);
    const r = this.rt.get(context)!;
    if (input.kind === "keyup" || input.kind === "dialup") {
      // act on the control that received the key-down, even if the page changed meanwhile
      const dc = r.downControl;
      if (dc) this.onUp(r, dc);
      return;
    }
    if (!control) return;
    switch (input.kind) {
      case "keydown":
      case "dialdown":
        return this.onDown(r, control);
      case "rotate": {
        if (r.isDown) r.rotated = true;
        const cw = input.dir === "right";
        const list = input.held
          ? (cw ? control.inputs.holdCw : control.inputs.holdCcw) ?? (cw ? control.inputs.cw : control.inputs.ccw)
          : cw
            ? control.inputs.cw
            : control.inputs.ccw;
        if (list) void this.runActions(list, control);
        else this.log.debug("input", `${control.id} has no ${cw ? "cw" : "ccw"} action`);
      }
    }
  }

  private hasClick(c: ControlDef) {
    return !!(c.inputs.push || c.inputs.pull);
  }

  private onDown(r: SlotRuntime, c: ControlDef) {
    if (r.isDown && r.downControl && r.downControl !== c) this.onUp(r, r.downControl); // missed key-up
    r.isDown = true;
    r.longFired = false;
    r.pressFired = false;
    r.rotated = false;
    r.downControl = c;
    if (r.longTimer) clearTimeout(r.longTimer);
    if (c.inputs.long)
      r.longTimer = setTimeout(() => {
        r.longFired = true;
        void this.runActions(c.inputs.long!, c);
      }, this.settings.longPressMs);
    if (!this.hasClick(c) && c.inputs.press) {
      r.pressFired = true;
      void this.runActions(c.inputs.press, c);
    }
  }

  private onUp(r: SlotRuntime, c: ControlDef) {
    if (!r.isDown) return;
    r.isDown = false;
    if (r.longTimer) clearTimeout(r.longTimer);
    r.longTimer = null;
    r.downControl = null;
    // a long press must not leave a momentary button stuck pressed
    if (r.longFired) {
      if (r.pressFired && c.inputs.release) void this.runActions(c.inputs.release, c);
      return;
    }
    if (!this.hasClick(c)) {
      if (c.inputs.release) void this.runActions(c.inputs.release, c);
      return;
    }
    if (r.rotated) return; // press-and-turn is not a click
    // click semantics: single = push, double = pull
    if (r.clickTimer) {
      clearTimeout(r.clickTimer);
      r.clickTimer = null;
      if (c.inputs.pull) void this.runActions(c.inputs.pull, c);
      return;
    }
    if (!c.inputs.pull) {
      if (c.inputs.push) void this.runActions(c.inputs.push, c);
      return;
    }
    r.clickTimer = setTimeout(() => {
      r.clickTimer = null;
      if (c.inputs.push) void this.runActions(c.inputs.push, c);
    }, this.settings.doublePressMs);
  }

  // ------------------------------------------------------------------ actions

  async runActions(actions: Action[], control?: ControlDef, depth = 0): Promise<void> {
    for (const a of actions) await this.exec(a, control, depth);
  }

  private record(a: Action, control: ControlDef | undefined, ok: boolean, error?: string) {
    this.stats.eventsSent++;
    const rec: EventRecord = { ts: Date.now(), action: a, control: control?.id, ok, error };
    this.emit("event-sent", rec);
    if (!ok) this.log.error("action", `Action failed: ${JSON.stringify(a)} -> ${error}`);
    else this.log.info("action", `${control?.id ?? "manual"}: ${describeAction(a)}`);
  }

  private async exec(a: Action, control: ControlDef | undefined, depth: number): Promise<void> {
    const scope: Scope = control ? this.scopeFor(control) : {};
    try {
      if (depth > 8) throw new Error("Action nesting too deep");
      switch (a.type) {
        case "event": {
          const param = typeof a.param === "string" ? evaluate(a.param, scope) : a.param;
          const extra = a.params?.map((x) => (typeof x === "string" ? evaluate(x, scope) : x));
          await this.sim.fire(a.name, param, extra);
          this.record(a, control, true);
          return;
        }
        case "calc":
          await this.sim.calc(a.code);
          this.record(a, control, true);
          return;
        case "lvar": {
          const pv = parseVar(a.name.includes(":") ? a.name : `L:${a.name}`);
          let value: number;
          if (a.op === "set") value = typeof a.value === "string" ? evaluate(a.value, scope) : a.value;
          else {
            if (!this.subscribed.has(pv.key)) {
              this.subscribed.add(pv.key);
              this.sim.subscribe(pv);
              this.log.warn("action", `Toggle of ${pv.key} without known state; assuming 0`);
            }
            value = (this.vars.get(pv.key)?.value ?? 0) ? 0 : 1;
          }
          await this.sim.write(pv, value);
          this.record(a, control, true);
          return;
        }
        case "sequence":
          for (const s of a.steps) {
            await this.exec(s, control, depth + 1);
            if (a.delayMs) await new Promise((r) => setTimeout(r, a.delayMs));
          }
          return;
        case "if":
          await this.runActions(evaluate(a.cond, scope) ? a.then : (a.else ?? []), control, depth + 1);
          return;
        case "page":
          if (a.op === "next") this.stepPage(1);
          else if (a.op === "prev") this.stepPage(-1);
          else if (a.page) this.goPage(a.page);
          return;
      }
    } catch (e) {
      this.record(a, control, false, (e as Error).message);
      this.emit("action-failed", control?.id);
    }
  }

  // ------------------------------------------------------------------ plugin / state

  setPlugin(connected: boolean, version?: string) {
    this.pluginState = { connected, version: version ?? this.pluginState.version, lastSeen: Date.now() };
    this.emitState();
  }

  /** Re-send all icons (e.g. plugin reconnected). */
  refreshIcons() {
    this.markAllDirty(true);
  }

  state(): BridgeState {
    const slots = [...this.slots.values()].map((s) => ({
      ...s,
      ordinal: this.ordinalOf(s),
      controlId: this.rt.get(s.context)?.controlId ?? null,
    }));
    return {
      sim: this.simStatus,
      plugin: this.pluginState,
      page: this.currentPage,
      layoutName: this.layout.name + (this.layoutMode === "auto" ? " (auto)" : ""),
      slots,
      stats: {
        varsSubscribed: this.subscribed.size,
        varsReceived: this.stats.varsReceived,
        eventsSent: this.stats.eventsSent,
        inputsReceived: this.stats.inputsReceived,
        iconsSent: this.stats.iconsSent,
        uptimeMs: Date.now() - this.started,
      },
      mockMode: this.sim.name === "mock",
    };
  }

  private stateTimer: NodeJS.Timeout | null = null;
  emitState() {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.emit("state", this.state());
    }, 50);
  }

  /** Direct sim write from the GUI variable explorer. */
  async writeVar(name: string, value: number) {
    const pv = parseVar(name.includes(":") ? name : `L:${name}`);
    await this.sim.write(pv, value);
    this.log.info("gui", `Wrote ${pv.key} = ${value}`);
  }
}

export function describeAction(a: Action): string {
  switch (a.type) {
    case "event":
      return `event ${a.name}${a.param !== undefined ? `(${[a.param, ...(a.params ?? [])].join(",")})` : ""}`;
    case "lvar":
      return a.op === "set" ? `set ${a.name} = ${a.value}` : `toggle ${a.name}`;
    case "calc":
      return `calc ${a.code}`;
    case "sequence":
      return `sequence[${a.steps.length}]`;
    case "if":
      return `if ${a.cond}`;
    case "page":
      return `page ${a.op}${a.page ? " " + a.page : ""}`;
  }
}
