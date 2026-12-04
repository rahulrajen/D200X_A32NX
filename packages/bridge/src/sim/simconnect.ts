import { EventEmitter } from "node:events";
import type { ParsedVar, SimStatus } from "@a32nx-d200x/shared";
import type { Logger } from "../logger.js";
import type { SimAdapter } from "./types.js";

type SC = typeof import("node-simconnect");
type Handle = import("node-simconnect").SimConnectConnection;

export interface SimConnectOptions {
  /** Remote SimConnect host (sim on another PC). Omit for local. */
  host?: string;
  port?: number;
  appName?: string;
  reconnectMs?: number;
}

interface VarEntry {
  parsed: ParsedVar;
  id: number;
  defined: boolean;
  requested: boolean;
  wanted: boolean;
}

const FIRST_DEF = 1000;
const EVT_AIRCRAFT_LOADED = 9000;
const EVT_SIM_START = 9001;
const FIRST_EVENT = 1;
const GROUP = 1;
const REQ_ENUM_INPUT_EVENTS = 8000;
const REQ_GET_INPUT_EVENT_BASE = 8100;

// MobiFlight WASM client-data protocol (used for H: events and raw calculator code)
const MF_CLIENT_NAME = "A32NXD200X";
const MF_CMD_AREA_ID = 9101;
const MF_CLIENT_CMD_AREA_ID = 9103;
const MF_DEF_ID = 9102;

const norm = (n: string) => n.replace(/^B:/i, "").toLowerCase();

/**
 * Real MSFS 2020 adapter.
 *
 * - L:/A: variables are read/written through ordinary SimConnect data definitions (the "L:"
 *   prefix is supported by MSFS 2020). Each variable gets its own definition so one bad
 *   variable can never break the others, and failures are attributed precisely.
 * - Custom FBW events (A32NX.*) and standard K: events are mapped by name with
 *   MapClientEventToSimEvent.
 * - B: input events use the MSFS Input Events API (EnumerateInputEvents / SetInputEvent);
 *   B: variables are read through SubscribeInputEvent.
 * - H: events and raw calculator code need the MobiFlight WASM module (experimental).
 */
export class SimConnectAdapter extends EventEmitter implements SimAdapter {
  readonly name = "simconnect";
  private sc: SC | null = null;
  private handle: Handle | null = null;
  private status: SimStatus = "disconnected";
  private detail: string | undefined;
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private connecting = false;
  private vars = new Map<string, VarEntry>();
  private byDefId = new Map<number, VarEntry>();
  private nextDef = FIRST_DEF;
  private events = new Map<string, number>();
  private nextEvent = FIRST_EVENT;
  /** sendId -> description, to explain SimConnect exceptions (bounded) */
  private sendIds = new Map<number, string>();
  private lastValues = new Map<string, number>();

  // input events (B:)
  private inputEvents = new Map<string, bigint>(); // normalised name -> hash
  private inputEventNames: string[] = [];
  private inputReady: Promise<void> = Promise.resolve();
  private resolveInputReady: (() => void) | null = null;
  private bWanted = new Map<string, ParsedVar>();
  private hashToKey = new Map<bigint, string>();
  private getReqToKey = new Map<number, string>();
  private nextGetReq = REQ_GET_INPUT_EVENT_BASE;

  // MobiFlight
  private mfState: "none" | "starting" | "ready" | "unavailable" = "none";
  private mfUnavailableAt = 0;
  private mfSizes = [1024, 255, 512, 256, 128, 64];
  private mfSize = 1024;
  private mfArray = 1;
  private mfExc: { at: number; name: string; what: string }[] = [];
  private mfGen = 0;
  private rebuildTimer: NodeJS.Timeout | null = null;
  private subscribedHashes = new Set<bigint>();
  private mfSent = 0;

  constructor(
    private readonly log: Logger,
    private readonly opts: SimConnectOptions = {},
  ) {
    super();
  }

  getStatus() {
    return { status: this.status, detail: this.detail };
  }

  diagnostics() {
    return {
      status: this.status,
      detail: this.detail,
      definedVariables: [...this.vars.values()].filter((v) => v.defined).length,
      requestedVariables: [...this.vars.values()].filter((v) => v.requested).length,
      mappedEvents: [...this.events.keys()],
      inputEventCount: this.inputEventNames.length,
      inputEventsSample: this.inputEventNames.filter((n) => /a32nx|fbw/i.test(n)).slice(0, 400),
      mobiflight: { state: this.mfState, commandsSent: this.mfSent, size: this.mfSize, arrayCount: this.mfArray, recentExceptions: this.mfExc.slice(-6) },
    };
  }

  private track(sendId: number, what: string) {
    this.sendIds.set(sendId, what);
    if (this.sendIds.size > 4000) {
      const first = this.sendIds.keys().next().value;
      if (first !== undefined) this.sendIds.delete(first);
    }
  }

  private setStatus(s: SimStatus, detail?: string) {
    this.status = s;
    this.detail = detail;
    this.emit("status", s, detail);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tryConnect();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      this.handle?.close();
    } catch {
      /* ignore */
    }
    this.handle = null;
    this.mfGen++;
    this.subscribedHashes.clear();
    for (const v of this.vars.values()) {
      v.defined = false;
      v.requested = false;
    }
    this.events.clear();
    this.mfState = "none";
    this.setStatus("disconnected");
  }

  private scheduleReconnect() {
    if (!this.running || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tryConnect();
    }, this.opts.reconnectMs ?? 3000);
  }

  private async tryConnect() {
    if (!this.running || this.connecting || this.handle) return;
    this.connecting = true;
    this.setStatus("connecting", "Waiting for MSFS SimConnect...");
    try {
      this.sc ??= await import("node-simconnect");
      const sc = this.sc;
      const options =
        this.opts.host !== undefined ? { remote: { host: this.opts.host, port: this.opts.port ?? 500 } } : undefined;
      const { recvOpen, handle } = await sc.open(this.opts.appName ?? "A32NX-D200X", sc.Protocol.KittyHawk, options);
      this.handle = handle;
      this.log.info(
        "simconnect",
        `Connected to ${recvOpen.applicationName} v${recvOpen.applicationVersionMajor}.${recvOpen.applicationVersionMinor} (SimConnect ${recvOpen.simConnectVersionMajor}.${recvOpen.simConnectVersionMinor})`,
      );
      this.setStatus("connected", `${recvOpen.applicationName}`);
      this.attach(handle);
    } catch (e) {
      this.log.debug("simconnect", `Connect failed: ${(e as Error).message ?? e}`);
      this.setStatus("disconnected", "Sim not running or SimConnect unavailable (retrying)");
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private attach(handle: Handle) {
    handle.on("simObjectData", (r) => {
      const e = this.byDefId.get(r.requestID);
      if (!e) return;
      let v: number;
      try {
        v = r.data.readFloat64();
      } catch (err) {
        this.log.warn("simconnect", `Bad data for ${e.parsed.key}: ${(err as Error).message}`);
        return;
      }
      this.lastValues.set(e.parsed.key, v);
      this.emit("var", e.parsed.key, v);
    });
    handle.on("exception", (ex) => {
      const what = this.sendIds.get((ex as { sendId?: number }).sendId ?? -1);
      if (what && /^mobiflight/i.test(what)) {
        // MobiFlight never acknowledges commands; exceptions are the only signal (see mfSetup)
        const name = String((ex as { exceptionName?: string }).exceptionName ?? "");
        this.mfExc.push({ at: Date.now(), name, what });
        if (this.mfExc.length > 50) this.mfExc.shift();
        if (this.mfState === "ready") this.mfFail(`SimConnect exception ${name} on '${what}'`);
        return;
      }
      this.log.warn("simconnect", `SimConnect exception ${JSON.stringify(ex, (_k, v) => (typeof v === "bigint" ? String(v) : v))}${what ? ` while: ${what}` : ""}`);
    });
    // AircraftLoaded is a *filename* system event; SimStart is a plain one. Either means the
    // user aircraft (and its L-vars) may have just appeared, so re-issue all requests.
    handle.on("eventFilename", (ev) => {
      if (ev.clientEventId === EVT_AIRCRAFT_LOADED) this.scheduleRebuild("aircraft loaded");
    });
    handle.on("event", (ev) => {
      if (ev.clientEventId === EVT_SIM_START) this.scheduleRebuild("sim start");
    });
    handle.on("inputEventsList", (r) => {
      // the list may arrive in several packets: merge instead of replacing
      for (const d of r.inputEventDescriptors) {
        if (!this.inputEvents.has(norm(d.name))) this.inputEventNames.push(d.name);
        this.inputEvents.set(norm(d.name), d.inputEventIdHash);
      }
      this.log.info("simconnect", `Input events available: ${this.inputEventNames.length}`);
      this.resolveInputReady?.();
      for (const v of this.bWanted.values()) this.activateB(v);
    });
    handle.on("subscribeInputEvent", (r) => {
      const key = this.hashToKey.get(r.inputEventIdHash);
      if (key && typeof r.value === "number") {
        this.lastValues.set(key, r.value);
        this.emit("var", key, r.value);
      }
    });
    handle.on("getInputEvent", (r) => {
      const key = this.getReqToKey.get(r.requestID);
      if (key && typeof r.value === "number") {
        this.lastValues.set(key, r.value);
        this.emit("var", key, r.value);
      }
    });
    const end = (why: string) => {
      if (this.handle !== handle) return;
      this.log.warn("simconnect", `Connection ended (${why})`);
      this.handle = null;
      (handle as unknown as EventEmitter).removeAllListeners();
      handle.on("error", () => undefined);
      try {
        handle.close();
      } catch {
        /* already closed */
      }
      this.mfGen++;
      this.subscribedHashes.clear();
      this.hashToKey.clear();
      this.inputEvents.clear();
      this.inputEventNames = [];
      this.getReqToKey.clear();
      for (const v of this.vars.values()) {
        v.defined = false;
        v.requested = false;
      }
      this.events.clear();
      this.mfState = "none";
      this.setStatus("disconnected", `Connection lost (${why}); retrying`);
      this.scheduleReconnect();
    };
    handle.on("quit", () => end("sim quit"));
    handle.on("close", () => end("closed"));
    handle.on("error", (err: unknown) => this.log.error("simconnect", `Socket error: ${String(err)}`));
    try {
      handle.subscribeToSystemEvent(EVT_AIRCRAFT_LOADED, "AircraftLoaded");
      handle.subscribeToSystemEvent(EVT_SIM_START, "SimStart");
    } catch (e) {
      this.log.debug("simconnect", `AircraftLoaded subscription failed: ${String(e)}`);
    }
    this.rebuild();
  }

  private scheduleRebuild(why: string) {
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      this.log.info("simconnect", `${why} -> re-requesting variables`);
      this.rebuild();
    }, 1500);
  }

  /** (Re)create all definitions + requests. */
  private rebuild() {
    const h = this.handle;
    if (!h) return;
    for (const e of this.vars.values()) {
      if (e.requested) {
        try {
          h.requestDataOnSimObject(e.id, e.id, 0, this.sc!.SimConnectPeriod.NEVER);
        } catch {
          /* ignore */
        }
      }
      e.defined = false;
      e.requested = false;
      try {
        h.clearDataDefinition(e.id);
      } catch {
        /* ignore */
      }
      if (e.wanted) this.activate(e);
    }
    // input events: (re)enumerate; new B: subscriptions are made when the list arrives
    this.inputEvents.clear();
    this.inputEventNames = [];
    this.inputReady = new Promise<void>((res) => {
      this.resolveInputReady = res;
      setTimeout(res, 4000);
    });
    try {
      this.track(h.enumerateInputEvents(REQ_ENUM_INPUT_EVENTS), "enumerate input events");
    } catch (e) {
      this.log.warn("simconnect", `enumerateInputEvents failed: ${(e as Error).message}`);
    }
  }

  private define(e: VarEntry): boolean {
    const h = this.handle;
    if (!h || !this.sc) return false;
    if (e.defined) return true;
    const sc = this.sc;
    const datum = e.parsed.kind === "L" ? `L:${e.parsed.name}` : e.parsed.name;
    const unit = e.parsed.kind === "L" ? "number" : e.parsed.unit;
    try {
      const id = h.addToDataDefinition(e.id, datum, unit, sc.SimConnectDataType.FLOAT64);
      this.track(id, `define ${e.parsed.key}`);
      e.defined = true;
      return true;
    } catch (err) {
      this.log.error("simconnect", `Cannot define ${e.parsed.key}: ${(err as Error).message}`);
      return false;
    }
  }

  private activate(e: VarEntry) {
    const h = this.handle;
    const sc = this.sc;
    if (!h || !sc || e.requested) return;
    if (!this.define(e)) return;
    try {
      const id = h.requestDataOnSimObject(
        e.id,
        e.id,
        sc.SimConnectConstants.OBJECT_ID_USER,
        sc.SimConnectPeriod.SIM_FRAME,
        sc.DataRequestFlag.DATA_REQUEST_FLAG_CHANGED,
      );
      this.track(id, `request ${e.parsed.key}`);
      e.requested = true;
    } catch (err) {
      this.log.error("simconnect", `Cannot request ${e.parsed.key}: ${(err as Error).message}`);
    }
  }

  private activateB(v: ParsedVar) {
    const h = this.handle;
    if (!h) return;
    const hash = this.inputEvents.get(norm(v.name));
    if (hash === undefined) {
      this.log.warn("simconnect", `Input event variable '${v.key}' not found in the sim's input event list`);
      return;
    }
    this.hashToKey.set(hash, v.key);
    try {
      if (!this.subscribedHashes.has(hash)) {
        this.subscribedHashes.add(hash);
        this.track(h.subscribeInputEvent(hash), `subscribe ${v.key}`);
      }
      const req = this.nextGetReq++;
      if (this.getReqToKey.size > 2000) this.getReqToKey.clear();
      this.getReqToKey.set(req, v.key);
      this.track(h.getInputEvent(req, hash), `get ${v.key}`);
    } catch (e) {
      this.log.warn("simconnect", `Cannot subscribe ${v.key}: ${(e as Error).message}`);
    }
  }

  private entry(v: ParsedVar): VarEntry {
    let e = this.vars.get(v.key);
    if (!e) {
      e = { parsed: v, id: this.nextDef++, defined: false, requested: false, wanted: false };
      this.vars.set(v.key, e);
      this.byDefId.set(e.id, e);
    }
    return e;
  }

  subscribe(v: ParsedVar): void {
    const cached = this.lastValues.get(v.key);
    if (v.kind === "B") {
      this.bWanted.set(v.key, v);
      if (cached !== undefined) this.emit("var", v.key, cached);
      if (this.inputEvents.size) this.activateB(v);
      return;
    }
    const e = this.entry(v);
    e.wanted = true;
    if (cached !== undefined) this.emit("var", v.key, cached);
    this.activate(e);
  }

  unsubscribe(key: string): void {
    this.bWanted.delete(key);
    const e = this.vars.get(key);
    if (!e) return;
    e.wanted = false;
    if (e.requested && this.handle && this.sc) {
      try {
        this.handle.requestDataOnSimObject(e.id, e.id, 0, this.sc.SimConnectPeriod.NEVER);
      } catch {
        /* ignore */
      }
      e.requested = false;
    }
  }

  async write(v: ParsedVar, value: number): Promise<void> {
    const h = this.handle;
    const sc = this.sc;
    if (!h || !sc) throw new Error("Sim not connected");
    if (v.kind === "B") {
      await this.setInput(v.name, value);
      return;
    }
    const e = this.entry(v);
    if (!this.define(e)) throw new Error(`Cannot define ${v.key}`);
    const buffer = new sc.RawBuffer(8);
    buffer.writeFloat64(value);
    const id = h.setDataOnSimObject(e.id, sc.SimConnectConstants.OBJECT_ID_USER, {
      buffer,
      arrayCount: 1,
      tagged: false,
    });
    this.track(id, `write ${v.key}=${value}`);
    this.log.debug("simconnect", `write ${v.key} = ${value}`);
  }

  /**
   * MSFS input events are enumerated by their base name (e.g. `A32NX_PED_ECP_ENG_PB`), but FBW's
   * documentation (and our catalog) uses the RPN-style names `B:A32NX_PED_ECP_ENG_PB_Push`.
   * Map the suffix to the value written with SetInputEvent:
   *   _Push / _On -> 1, _Release / _Off -> 0, _Toggle -> flip, _Inc / _Dec -> +-1, _Set -> param.
   */
  private async setInput(name: string, param: number) {
    const h = this.handle;
    if (!h) throw new Error("Sim not connected");
    await this.inputReady;
    const raw = name.replace(/^B:/i, "");
    let base = raw;
    let suffix = "";
    let hash = this.inputEvents.get(raw.toLowerCase());
    if (hash === undefined) {
      const m = /^(.*)_(Push|Release|Inc|Dec|Toggle|Set|On|Off)$/i.exec(raw);
      if (m) {
        base = m[1];
        suffix = m[2].toLowerCase();
        hash = this.inputEvents.get(base.toLowerCase());
      }
    }
    if (hash === undefined) {
      const near = this.inputEventNames.filter((n) => n.toLowerCase().includes(raw.toLowerCase().slice(0, 12))).slice(0, 5);
      throw new Error(
        `Input event '${name}' not found (${this.inputEventNames.length} known${near.length ? `; similar: ${near.join(", ")}` : ""})`,
      );
    }
    const cur = this.lastValues.get(`B:${base}`) ?? 0;
    let value = param;
    switch (suffix) {
      case "push":
      case "on":
        value = 1;
        break;
      case "release":
      case "off":
        value = 0;
        break;
      case "toggle":
        value = cur ? 0 : 1;
        break;
      case "inc":
        value = cur + 1;
        break;
      case "dec":
        value = Math.max(0, cur - 1);
        break;
    }
    this.track(h.setInputEvent(hash, value), `input event ${base}=${value} (${name})`);
    this.log.info("simconnect", `input event ${base} = ${value} (from ${name})`);
  }

  async fire(eventName: string, param: number | undefined, extra?: number[]): Promise<void> {
    const h = this.handle;
    const sc = this.sc;
    if (!h || !sc) throw new Error("Sim not connected");
    if (/^B:/i.test(eventName)) return this.setInput(eventName, param ?? 1);
    if (/^H:/i.test(eventName)) return this.calc(`(>${eventName})`);
    const name = eventName.replace(/^K:/i, "");
    let id = this.events.get(name);
    if (id === undefined) {
      id = this.nextEvent++;
      this.events.set(name, id);
      this.track(h.mapClientEventToSimEvent(id, name), `map event ${name}`);
      h.addClientEventToNotificationGroup(GROUP, id, false);
      h.setNotificationGroupPriority(GROUP, sc.NotificationPriority.HIGHEST);
    }
    const sid = extra?.length
      ? h.transmitClientEventEx(
          sc.SimConnectConstants.OBJECT_ID_USER,
          id,
          GROUP,
          sc.EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY,
          Math.trunc(param ?? 0),
          ...extra.slice(0, 4).map((x) => Math.trunc(x)),
        )
      : h.transmitClientEvent(
          sc.SimConnectConstants.OBJECT_ID_USER,
          id,
          Math.trunc(param ?? 0),
          GROUP,
          sc.EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY,
        );
    this.track(sid, `fire ${name}(${param ?? 0})`);
    this.log.debug("simconnect", `event ${name}(${param ?? 0})`);
  }

  // ---------------------------------------------------------------- MobiFlight WASM

  private writeMfString(areaId: number, text: string) {
    const h = this.handle!;
    const size = this.mfSize;
    const buf = Buffer.alloc(size);
    buf.write(text, 0, size - 1, "latin1");
    this.track(h.setClientData(areaId, MF_DEF_ID, 0, this.mfArray, size, buf), `mobiflight '${text.slice(0, 60)}'`);
  }

  private mfFail(reason: string) {
    if (this.mfState !== "unavailable")
      this.log.error(
        "simconnect",
        `MobiFlight WASM channel unavailable (${reason}). Controls that need H: events or calculator code (ISIS, RMP, ATC keypad, clock) cannot work. Install/update the MobiFlight WASM module (MobiFlight Connector -> Settings -> 'Install WASM module'), restart MSFS and the bridge. Last tried: size ${this.mfSize}, arrayCount ${this.mfArray}.`,
      );
    this.mfState = "unavailable";
    this.mfUnavailableAt = Date.now();
  }

  /**
   * Opens the MobiFlight command channel. The WASM module never acknowledges commands, so the only
   * feedback is SimConnect exceptions. Message size and the SetClientData array-count field are
   * negotiated: every combination is tried until a probe command produces no exception.
   */
  private async mfSetup() {
    const h = this.handle;
    if (!h) throw new Error("Sim not connected");
    if (this.mfState === "ready") return;
    if (this.mfState === "starting") {
      await new Promise((r) => setTimeout(r, 600));
      return;
    }
    this.mfState = "starting";
    const gen = this.mfGen;
    this.log.info("simconnect", "Setting up MobiFlight WASM channel (needed for H: events / calc code)");
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let ok = false;
    let lastErr = "no attempt";
    outer: for (const size of this.mfSizes) {
      for (const arr of [1, 0]) {
        if (gen !== this.mfGen || this.handle !== h) throw new Error("Sim connection changed during MobiFlight setup; retry");
        this.mfSize = size;
        this.mfArray = arr;
        try {
          h.clearClientDataDefinition(MF_DEF_ID);
        } catch {
          /* first time */
        }
        this.track(h.mapClientDataNameToID("MobiFlight.Command", MF_CMD_AREA_ID), "map MobiFlight.Command");
        this.track(h.addToClientDataDefinition(MF_DEF_ID, 0, size), "define MobiFlight command");
        const t0 = Date.now();
        this.writeMfString(MF_CMD_AREA_ID, `MF.Clients.Add.${MF_CLIENT_NAME}`);
        await sleep(450);
        let bad = this.mfExc.filter((e) => e.at >= t0);
        if (bad.length) {
          lastErr = `${bad[0].name} (size ${size}, arrayCount ${arr})`;
          if (bad[0].name !== "OUT_OF_BOUNDS") break outer; // area missing: no size will help
          continue;
        }
        this.track(h.mapClientDataNameToID(`${MF_CLIENT_NAME}.Command`, MF_CLIENT_CMD_AREA_ID), "map client command area");
        const t1 = Date.now();
        this.writeMfString(MF_CLIENT_CMD_AREA_ID, "MF.SimVars.Set.0 (>L:A32NXD200X_MF_PING)");
        await sleep(350);
        bad = this.mfExc.filter((e) => e.at >= t1);
        if (bad.length) {
          lastErr = `${bad[0].name} on client area (size ${size}, arrayCount ${arr})`;
          if (bad[0].name !== "OUT_OF_BOUNDS") break outer;
          continue;
        }
        ok = true;
        this.log.info("simconnect", `MobiFlight WASM channel ready (message size ${size}, arrayCount ${arr})`);
        break outer;
      }
    }
    if (!ok) {
      this.mfFail(lastErr);
      throw new Error(`MobiFlight WASM module not available (${lastErr})`);
    }
    this.mfState = "ready";
  }

  async calc(code: string): Promise<void> {
    if (!this.handle) throw new Error("Sim not connected");
    if (this.mfState === "unavailable") {
      if (Date.now() - this.mfUnavailableAt < 60000)
        throw new Error("MobiFlight WASM module is not available (needed for H: events / calculator code); see the bridge log");
      this.mfState = "none"; // try again after a minute
    }
    await this.mfSetup();
    this.writeMfString(MF_CLIENT_CMD_AREA_ID, `MF.SimVars.Set.${code}`);
    this.mfSent++;
    this.log.info("simconnect", `Sent calculator code via MobiFlight WASM: ${code} (MobiFlight never acknowledges; check the aircraft)`);
  }
}
