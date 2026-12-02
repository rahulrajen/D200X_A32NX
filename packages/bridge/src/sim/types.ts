import type { EventEmitter } from "node:events";
import type { ParsedVar } from "@a32nx-d200x/shared";
import type { SimStatus } from "@a32nx-d200x/shared";

/**
 * Everything the bridge needs from a simulator. Two implementations exist:
 *  - SimConnectAdapter  (real MSFS 2020 via node-simconnect)
 *  - MockAdapter        (fake A32NX for development without the sim)
 *
 * Events emitted:
 *   "var"    (key: string, value: number)
 *   "status" (status: SimStatus, detail?: string)
 */
export interface SimAdapter extends EventEmitter {
  readonly name: string;
  getStatus(): { status: SimStatus; detail?: string };
  start(): void;
  stop(): void;
  /** Idempotent. Value arrives via "var" events (first value as soon as available). */
  subscribe(v: ParsedVar): void;
  unsubscribe(key: string): void;
  /** Write an L: or A: variable. Resolves when the write was sent (not when applied). */
  write(v: ParsedVar, value: number): Promise<void>;
  /** Fire a (custom) client event, e.g. `A32NX.FCU_HDG_PUSH`. */
  fire(eventName: string, param: number | undefined, extra?: number[]): Promise<void>;
  /** Execute RPN calculator code (MobiFlight WASM). Rejects if unsupported. */
  calc(code: string): Promise<void>;
  /** Extra information for the diagnostics bundle. */
  diagnostics?(): unknown;
}
