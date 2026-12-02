import { EventEmitter } from "node:events";
import { appendFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { LogEntry, LogLevel } from "@a32nx-d200x/shared";

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/**
 * Ring-buffer logger. Everything logged here is shown live in the GUI and written to a
 * rotating file so users can send logs back for troubleshooting.
 */
export class Logger extends EventEmitter {
  private ring: LogEntry[] = [];
  private fileOk = true;
  constructor(
    private readonly file: string | null,
    private readonly consoleLevel: LogLevel = "info",
    private readonly max = 2000,
  ) {
    super();
    if (file) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        try {
          if (statSync(file).size > 5_000_000) renameSync(file, file + ".1");
        } catch {
          /* no file yet */
        }
      } catch {
        this.fileOk = false;
      }
    }
  }

  log(level: LogLevel, src: string, msg: string, data?: unknown): void {
    const entry: LogEntry = { ts: Date.now(), level, src, msg };
    if (data !== undefined) entry.data = data;
    this.ring.push(entry);
    if (this.ring.length > this.max) this.ring.splice(0, this.ring.length - this.max);
    this.emit("entry", entry);
    if (RANK[level] >= RANK[this.consoleLevel]) {
      const t = new Date(entry.ts).toISOString().slice(11, 23);
      const line = `${t} ${level.toUpperCase().padEnd(5)} [${src}] ${msg}${data !== undefined ? " " + safeJson(data) : ""}`;
      (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
    }
    if (this.file && this.fileOk) {
      try {
        appendFileSync(this.file, JSON.stringify(entry) + "\n");
      } catch {
        this.fileOk = false;
      }
    }
  }

  debug = (src: string, msg: string, data?: unknown) => this.log("debug", src, msg, data);
  info = (src: string, msg: string, data?: unknown) => this.log("info", src, msg, data);
  warn = (src: string, msg: string, data?: unknown) => this.log("warn", src, msg, data);
  error = (src: string, msg: string, data?: unknown) => this.log("error", src, msg, data);

  history(): LogEntry[] {
    return [...this.ring];
  }
  clear(): void {
    this.ring = [];
  }
}

export function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
