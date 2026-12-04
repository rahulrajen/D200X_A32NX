#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT } from "@a32nx-d200x/shared";
import { loadCatalog, loadLayout } from "./catalog.js";
import { DEFAULT_SETTINGS, Engine, type Settings } from "./engine.js";
import { Logger } from "./logger.js";
import { startServer } from "./server.js";
import { MockAdapter } from "./sim/mock.js";
import { SimConnectAdapter } from "./sim/simconnect.js";
import type { SimAdapter } from "./sim/types.js";

const VERSION = "0.1.3";
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

if (flag("help") || flag("h")) {
  console.log(`A32NX D200X bridge v${VERSION}

Usage: node dist/index.js [options]
  --mock               Use the built-in fake A32NX (no MSFS needed)
  --port <n>           HTTP/WebSocket port (default ${DEFAULT_PORT})
  --host <addr>        Bind address (default 127.0.0.1)
  --lan                Shortcut for --host 0.0.0.0: open the GUI from other PCs on your network
                       (the Studio plugin connection stays restricted to this PC)
  --data <dir>         User data dir: layout, edited controls, logs (default <repo>/data)
  --catalog <dir>      Catalog dir (default <repo>/catalog)
  --simconnect-host <h> --simconnect-port <p>   Connect to SimConnect on another PC
  --debug              Verbose console logging
`);
  process.exit(0);
}

const dataDir = resolve(arg("data") ?? join(repoRoot, "data"));
const catalogDir = resolve(arg("catalog") ?? join(repoRoot, "catalog"));
const publicDir = resolve(here, "..", "public");
const port = Number(arg("port") ?? DEFAULT_PORT);
const host = flag("lan") ? "0.0.0.0" : (arg("host") ?? "127.0.0.1");
mkdirSync(dataDir, { recursive: true });

const log = new Logger(join(dataDir, "logs", "bridge.log"), flag("debug") ? "debug" : "info");
log.info("main", `A32NX D200X bridge v${VERSION} on Node ${process.version}`);
log.info("main", `data=${dataDir} catalog=${catalogDir}`);

// settings
const settingsFile = join(dataDir, "settings.json");
let settings: Settings = { ...DEFAULT_SETTINGS };
if (existsSync(settingsFile)) {
  try {
    settings = { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(settingsFile, "utf8")) };
  } catch (e) {
    log.warn("main", `settings.json unreadable, using defaults: ${(e as Error).message}`);
  }
}
export function saveSettings(s: Settings) {
  writeFileSync(settingsFile, JSON.stringify(s, null, 2));
}

const makeSim = (mode: "mock" | "simconnect"): SimAdapter =>
  mode === "mock"
    ? new MockAdapter(log)
    : new SimConnectAdapter(log, {
        host: arg("simconnect-host"),
        port: arg("simconnect-port") ? Number(arg("simconnect-port")) : undefined,
      });

const catalog = loadCatalog(catalogDir, dataDir, log);
const layout = loadLayout(dataDir, catalogDir);
const engine = new Engine(log, makeSim(flag("mock") ? "mock" : "simconnect"), catalog, layout, settings);

const srv = startServer({ engine, log, port, host, publicDir, catalogDir, dataDir, version: VERSION, makeSim, saveSettings });
engine.start();

if (host === "0.0.0.0" || host === "::") {
  const ips = Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => n!.address);
  log.info("main", `Open the GUI on this PC:  http://localhost:${port}`);
  for (const ip of ips) log.info("main", `Open the GUI from your network:  http://${ip}:${port}`);
  log.warn("main", "LAN mode: anyone on your network can open the GUI and control the aircraft. Use only on a trusted network. (Windows Firewall may ask to allow Node.js: allow 'Private networks'.)");
} else {
  log.info("main", `Open the GUI:  http://${host}:${port}`);
}
if (flag("mock")) log.info("main", "Running with the MOCK simulator.");

const shutdown = () => {
  log.info("main", "Shutting down");
  engine.stop();
  srv.close();
  setTimeout(() => process.exit(0), 200);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("uncaughtException", (e) => log.error("main", `Uncaught: ${e.stack ?? e}`));
process.on("unhandledRejection", (e) => log.error("main", `Unhandled rejection: ${String(e)}`));
