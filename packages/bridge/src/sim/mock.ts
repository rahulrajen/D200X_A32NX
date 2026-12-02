import { EventEmitter } from "node:events";
import type { ParsedVar, SimStatus } from "@a32nx-d200x/shared";
import type { Logger } from "../logger.js";
import type { SimAdapter } from "./types.js";

const L = (n: string) => `L:${n}`;

/**
 * Fake A32NX for development without the simulator.
 *
 * It models the FCU (AFS + EFIS) closely enough to exercise knobs, push/pull, managed dots,
 * dashes and button lights; every other L: variable simply stores what is written to it, so
 * overhead pushbuttons and switches toggle visibly too.
 */
export class MockAdapter extends EventEmitter implements SimAdapter {
  readonly name = "mock";
  private vals = new Map<string, number>();
  private subs = new Set<string>();
  private status: SimStatus = "disconnected";

  constructor(private readonly log: Logger) {
    super();
    this.reset();
  }

  getStatus() {
    return { status: this.status, detail: "Mock simulator (no MSFS needed)" };
  }

  start(): void {
    this.status = "mock";
    this.emit("status", this.status, "Mock simulator");
    for (const k of this.subs) this.emit("var", k, this.get(k));
  }
  stop(): void {
    this.status = "disconnected";
    this.emit("status", this.status);
  }

  private reset() {
    const s = (n: string, v: number) => this.vals.set(L(n), v);
    s("A32NX_FCU_HEALTHY", 1);
    s("A32NX_FCU_AFS_DISPLAY_SPD_MACH_VALUE", 250);
    s("A32NX_FCU_AFS_DISPLAY_SPD_MACH_DASHES", 0);
    s("A32NX_FCU_AFS_DISPLAY_SPD_MACH_MANAGED", 0);
    s("A32NX_FCU_AFS_DISPLAY_MACH_MODE", 0);
    s("A32NX_FCU_AFS_DISPLAY_HDG_TRK_VALUE", 90);
    s("A32NX_FCU_AFS_DISPLAY_HDG_TRK_DASHES", 0);
    s("A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED", 0);
    s("A32NX_FCU_AFS_DISPLAY_TRK_FPA_MODE", 0);
    s("A32NX_FCU_AFS_DISPLAY_ALT_VALUE", 10000);
    s("A32NX_FCU_AFS_DISPLAY_LVL_CH_MANAGED", 0);
    s("A32NX_FCU_AFS_DISPLAY_VS_FPA_VALUE", 0);
    s("A32NX_FCU_AFS_DISPLAY_VS_FPA_DASHES", 1);
    s("A32NX_FCU_ALT_INCREMENT_1000", 0);
    for (const b of ["AP_1", "AP_2", "ATHR", "LOC", "EXPED", "APPR"]) s(`A32NX_FCU_${b}_LIGHT_ON`, 0);
    for (const side of ["L", "R"]) {
      s(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE`, 1013);
      s(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE_MODE`, 1);
      s(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_MODE`, 1);
      s(`A32NX_FCU_EFIS_${side}_BARO_IS_INHG`, 0);
      for (const b of ["FD", "LS", "CSTR", "WPT", "VORD", "NDB", "ARPT"]) s(`A32NX_FCU_EFIS_${side}_${b}_LIGHT_ON`, 0);
    }
  }

  private get(k: string): number {
    return this.vals.get(k) ?? 0;
  }
  private set(k: string, v: number) {
    const prev = this.vals.get(k);
    this.vals.set(k, v);
    if (prev !== v && this.subs.has(k)) this.emit("var", k, v);
  }
  private n(name: string) {
    return L(name);
  }

  subscribe(v: ParsedVar): void {
    this.subs.add(v.key);
    if (this.status === "mock") queueMicrotask(() => this.emit("var", v.key, this.get(v.key)));
  }
  unsubscribe(key: string): void {
    this.subs.delete(key);
  }

  async write(v: ParsedVar, value: number): Promise<void> {
    this.log.debug("mock", `write ${v.key} = ${value}`);
    this.set(v.key, value);
  }

  async calc(code: string): Promise<void> {
    this.log.info("mock", `calc '${code}' accepted (no mock behaviour)`);
  }

  async fire(name: string, p: number | undefined, extra?: number[]): Promise<void> {
    if (extra?.length) this.log.debug("mock", `event ${name} extra params ${extra.join(",")}`);
    const param = p ?? 0;
    this.log.debug("mock", `event ${name}(${param})`);
    if (!this.handleFcu(name, param)) {
      this.set(this.n("MOCK_LAST_EVENT_COUNT"), this.get(this.n("MOCK_LAST_EVENT_COUNT")) + 1);
      this.log.info("mock", `event '${name}' has no mock behaviour (accepted)`);
    }
  }

  private toggle(name: string) {
    const k = this.n(name);
    this.set(k, this.get(k) ? 0 : 1);
  }

  private handleFcu(name: string, param: number): boolean {
    let m: RegExpExecArray | null;
    const g = (n: string) => this.get(this.n(n));
    const s = (n: string, v: number) => this.set(this.n(n), v);
    const wrap = (v: number, lo: number, hi: number) => (v > hi ? lo : v < lo ? hi : v);

    if ((m = /^A32NX\.FCU_AP_(\d)_PUSH$/.exec(name))) return this.toggle(`A32NX_FCU_AP_${m[1]}_LIGHT_ON`), true;
    if (name === "A32NX.FCU_ATHR_PUSH") return this.toggle("A32NX_FCU_ATHR_LIGHT_ON"), true;
    if (name === "A32NX.FCU_LOC_PUSH") return this.toggle("A32NX_FCU_LOC_LIGHT_ON"), true;
    if (name === "A32NX.FCU_APPR_PUSH") return this.toggle("A32NX_FCU_APPR_LIGHT_ON"), true;
    if (name === "A32NX.FCU_EXPED_PUSH") return this.toggle("A32NX_FCU_EXPED_LIGHT_ON"), true;
    if (name === "A32NX.FCU_AP_DISCONNECT_PUSH") {
      s("A32NX_FCU_AP_1_LIGHT_ON", 0);
      s("A32NX_FCU_AP_2_LIGHT_ON", 0);
      return true;
    }

    if ((m = /^A32NX\.FCU_(SPD|HDG)_(INC|DEC)$/.exec(name))) {
      const key = m[1] === "SPD" ? "SPD_MACH" : "HDG_TRK";
      if (g(`A32NX_FCU_AFS_DISPLAY_${key}_MANAGED`) && g(`A32NX_FCU_AFS_DISPLAY_${key}_DASHES`)) return true;
      const dir = m[2] === "INC" ? 1 : -1;
      const cur = g(`A32NX_FCU_AFS_DISPLAY_${key}_VALUE`);
      if (m[1] === "HDG") s(`A32NX_FCU_AFS_DISPLAY_${key}_VALUE`, wrap(cur + dir, 0, 359));
      else if (g("A32NX_FCU_AFS_DISPLAY_MACH_MODE")) s(`A32NX_FCU_AFS_DISPLAY_${key}_VALUE`, Math.round(Math.min(0.99, Math.max(0.1, cur + dir * 0.01)) * 100) / 100);
      else s(`A32NX_FCU_AFS_DISPLAY_${key}_VALUE`, Math.min(399, Math.max(100, cur + dir)));
      return true;
    }
    if ((m = /^A32NX\.FCU_(SPD|HDG)_(PUSH|PULL)$/.exec(name))) {
      const key = m[1] === "SPD" ? "SPD_MACH" : "HDG_TRK";
      const managed = m[2] === "PUSH" ? 1 : 0;
      s(`A32NX_FCU_AFS_DISPLAY_${key}_MANAGED`, managed);
      s(`A32NX_FCU_AFS_DISPLAY_${key}_DASHES`, managed);
      return true;
    }
    if (name === "A32NX.FCU_SPD_MACH_TOGGLE_PUSH") {
      const mach = g("A32NX_FCU_AFS_DISPLAY_MACH_MODE");
      s("A32NX_FCU_AFS_DISPLAY_MACH_MODE", mach ? 0 : 1);
      s("A32NX_FCU_AFS_DISPLAY_SPD_MACH_VALUE", mach ? 250 : 0.78);
      return true;
    }
    if (name === "A32NX.FCU_TRK_FPA_TOGGLE_PUSH") return this.toggle("A32NX_FCU_AFS_DISPLAY_TRK_FPA_MODE"), true;
    if ((m = /^A32NX\.FCU_ALT_(INC|DEC)$/.exec(name))) {
      const step = param === 100 || param === 1000 ? param : g("A32NX_FCU_ALT_INCREMENT_1000") ? 1000 : 100;
      const v = g("A32NX_FCU_AFS_DISPLAY_ALT_VALUE") + (m[1] === "INC" ? step : -step);
      s("A32NX_FCU_AFS_DISPLAY_ALT_VALUE", Math.min(49000, Math.max(100, v)));
      return true;
    }
    if (name === "A32NX.FCU_ALT_INCREMENT_TOGGLE") return this.toggle("A32NX_FCU_ALT_INCREMENT_1000"), true;
    if (name === "A32NX.FCU_ALT_PUSH") return s("A32NX_FCU_AFS_DISPLAY_LVL_CH_MANAGED", 1), true;
    if (name === "A32NX.FCU_ALT_PULL") return s("A32NX_FCU_AFS_DISPLAY_LVL_CH_MANAGED", 0), true;
    if ((m = /^A32NX\.FCU_VS_(INC|DEC)$/.exec(name))) {
      if (g("A32NX_FCU_AFS_DISPLAY_VS_FPA_DASHES")) return true;
      const v = g("A32NX_FCU_AFS_DISPLAY_VS_FPA_VALUE") + (m[1] === "INC" ? 100 : -100);
      s("A32NX_FCU_AFS_DISPLAY_VS_FPA_VALUE", Math.min(6000, Math.max(-6000, v)));
      return true;
    }
    if (name === "A32NX.FCU_VS_PUSH") return s("A32NX_FCU_AFS_DISPLAY_VS_FPA_DASHES", 1), true;
    if (name === "A32NX.FCU_VS_PULL") {
      s("A32NX_FCU_AFS_DISPLAY_VS_FPA_VALUE", 0);
      s("A32NX_FCU_AFS_DISPLAY_VS_FPA_DASHES", 0);
      return true;
    }

    if ((m = /^A32NX\.FCU_EFIS_([LR])_(FD|LS|CSTR|WPT|VORD|NDB|ARPT)_PUSH$/.exec(name)))
      return this.toggle(`A32NX_FCU_EFIS_${m[1]}_${m[2]}_LIGHT_ON`), true;
    if ((m = /^A32NX\.FCU_EFIS_([LR])_BARO_(INC|DEC)$/.exec(name))) {
      const side = m[1];
      const inhg = g(`A32NX_FCU_EFIS_${side}_BARO_IS_INHG`);
      const d = m[2] === "INC" ? 1 : -1;
      const cur = g(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE`);
      const next = inhg ? Math.round((cur + d * 0.01) * 100) / 100 : cur + d;
      if (g(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_MODE`) !== 0) s(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE`, next);
      return true;
    }
    if ((m = /^A32NX\.FCU_EFIS_([LR])_BARO_(PUSH|PULL)$/.exec(name))) {
      s(`A32NX_FCU_EFIS_${m[1]}_DISPLAY_BARO_MODE`, m[2] === "PUSH" ? 0 : 1);
      return true;
    }
    return false;
  }
}
