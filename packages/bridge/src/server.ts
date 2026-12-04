import { createServer, type IncomingMessage, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type {
  BridgeToGui,
  BridgeToPlugin,
  ControlDef,
  GuiToBridge,
  PluginToBridge,
  SlotInfo,
} from "@a32nx-d200x/shared";
import { deleteUserControl, layoutProblem, loadCatalog, saveLayout, saveUserControl } from "./catalog.js";
import { basename } from "node:path";
import type { Engine, EventRecord } from "./engine.js";
import { DEFAULT_SETTINGS, type Settings } from "./engine.js";
import type { Logger } from "./logger.js";
import type { SimAdapter } from "./sim/types.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

export interface ServerDeps {
  engine: Engine;
  log: Logger;
  port: number;
  host: string;
  publicDir: string;
  catalogDir: string;
  dataDir: string;
  version: string;
  makeSim: (mode: "mock" | "simconnect") => SimAdapter;
  saveSettings: (s: Settings) => void;
}

export function startServer(d: ServerDeps): { server: Server; close: () => void } {
  const { engine, log } = d;
  const plugins = new Set<WebSocket>();
  const guis = new Set<WebSocket>();
  const lastIcons = new Map<string, { svg: string; controlId: string | null }>();

  const send = (ws: WebSocket, msg: BridgeToPlugin | BridgeToGui) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const toPlugins = (msg: BridgeToPlugin) => plugins.forEach((w) => send(w, msg));
  const toGuis = (msg: BridgeToGui) => guis.forEach((w) => send(w, msg));

  const catalogMsg = (): BridgeToGui => {
    const cat = engine.getCatalog();
    return {
      type: "catalog",
      controls: [...cat.controls.values()].map((e) => ({ control: e.control, source: e.source, file: e.file })),
      problems: cat.problems,
    };
  };

  // ------------------------------------------------------------ engine -> clients
  engine.on("icon", (slot: SlotInfo, svg: string, controlId: string | null) => {
    lastIcons.set(slot.id, { svg, controlId });
    toPlugins({ type: "icon", context: slot.context, svg });
    toGuis({ type: "icon", slot: slot.id, svg, controlId });
  });
  engine.on("state", (state) => toGuis({ type: "state", state }));
  engine.on("vars", (vars, full) => toGuis({ type: "vars", vars, full }));
  engine.on("layout", (layout) => toGuis({ type: "layout", layout }));
  engine.on("catalog", () => toGuis(catalogMsg()));
  engine.on("event-sent", (rec: EventRecord) =>
    toGuis({ type: "event-sent", ts: rec.ts, action: rec.action, ok: rec.ok, error: rec.error }),
  );
  engine.on("action-failed", () => {
    /* plugin alert is sent per-slot in handlePluginInput if needed */
  });
  log.on("entry", (entry) => toGuis({ type: "log", entry }));

  // ------------------------------------------------------------ http
  const http = createServer((req, res) => {
    try {
      handleHttp(req, res);
    } catch (e) {
      log.warn("server", `Bad HTTP request: ${(e as Error).message}`);
      if (!res.headersSent) res.writeHead(400);
      res.end("Bad request");
    }
  });

  function handleHttp(req: IncomingMessage, res: import("node:http").ServerResponse) {
    if (!hostAllowed(req)) {
      res.writeHead(403).end("Forbidden (host)");
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/api/diagnostics") {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-disposition": 'attachment; filename="a32nx-d200x-diagnostics.json"',
      });
      res.end(JSON.stringify(diagnostics(), null, 2));
      return;
    }
    if (url.pathname === "/api/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, version: d.version }));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/index.html";
    const file = normalize(join(d.publicDir, rel));
    if (!file.startsWith(d.publicDir + sep) && file !== d.publicDir) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    if (existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
      res.end(readFileSync(file));
    } else if (!existsSync(join(d.publicDir, "index.html"))) {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("GUI not built yet. Run: npm run build");
    } else {
      res.writeHead(404).end("Not found");
    }
  }

  /** Block DNS-rebinding: the Host header must be an IP literal or localhost (or the bound host). */
  function hostAllowed(req: IncomingMessage): boolean {
    if (d.host !== "127.0.0.1" && d.host !== "localhost") return true; // user opted into LAN access
    const h = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "";
  }
  /**
   * Block cross-site WebSocket hijacking: browsers always send Origin. The GUI must come from
   * this very server. The Studio plugin runs in an embedded webview with an opaque/file origin,
   * so /plugin only rejects origins that are ordinary websites.
   */
  function originAllowed(req: IncomingMessage, path: string): boolean {
    const origin = req.headers.origin;
    if (!origin || origin === "null") return true;
    let o: URL;
    try {
      o = new URL(origin);
    } catch {
      return false;
    }
    if (o.protocol === "file:" || o.protocol === "qrc:") return path === "/plugin";
    if (d.host !== "127.0.0.1" && d.host !== "localhost" && o.host === req.headers.host) return true;
    const local = o.hostname === "localhost" || o.hostname === "127.0.0.1" || o.hostname === "[::1]";
    // the dev static server (plugin app.html in a browser) is also local
    return local && (path === "/plugin" || Number(o.port || 80) === d.port);
  }

  function isLoopback(addr: string | undefined): boolean {
    return !addr || addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
  }

  function diagnostics() {
    const vars = engine.snapshotVars();
    const never = Object.entries(vars)
      .filter(([, v]) => v.value === null)
      .map(([k]) => k);
    return {
      generatedAt: new Date().toISOString(),
      version: d.version,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      state: engine.state(),
      settings: engine.settings,
      layout: { name: engine.getLayout().name, mode: engine.getLayoutMode(), pages: engine.getLayout().pages.map((p) => p.id) },
      catalogProblems: engine.getCatalog().problems,
      simulator: { backend: engine.simName, details: engine.simDiagnostics() },
      variablesNeverReceived: never,
      variables: vars,
      recentLog: log.history().slice(-600),
    };
  }

  // ------------------------------------------------------------ ws
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  http.on("upgrade", (req: IncomingMessage, socket, head) => {
    let path = "";
    try {
      path = new URL(req.url ?? "/", "http://x").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if ((path !== "/plugin" && path !== "/gui") || !hostAllowed(req) || !originAllowed(req, path)) {
      log.warn("server", `Rejected WebSocket upgrade for ${path} (origin '${req.headers.origin ?? ""}', host '${req.headers.host ?? ""}')`);
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    // the Studio plugin always runs on this PC, even when the GUI is opened to the LAN
    if (path === "/plugin" && !isLoopback(req.socket.remoteAddress)) {
      log.warn("server", `Rejected /plugin connection from non-local address ${req.socket.remoteAddress}`);
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => (path === "/plugin" ? onPlugin(ws) : onGui(ws)));
  });

  function onPlugin(ws: WebSocket) {
    plugins.add(ws);
    log.info("plugin", "Plugin connected");
    ws.on("message", (raw) => {
      let msg: PluginToBridge;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        log.warn("plugin", "Invalid JSON from plugin");
        return;
      }
      switch (msg.type) {
        case "hello":
          engine.clearSlots();
          lastIcons.clear();
          engine.setPlugin(true, msg.version);
          log.info("plugin", `Hello from plugin v${msg.version}${msg.studio ? ` (Studio ${msg.studio})` : ""}`);
          send(ws, {
            type: "welcome",
            controls: engine.allControls().map((c) => ({ id: c.id, label: c.label, panel: c.panel, input: c.input })),
          });
          return;
        case "slot":
          engine.registerSlot(msg.slot);
          return;
        case "slot-removed":
          engine.removeSlot(msg.context);
          return;
        case "input":
          engine.handleInput(msg.context, msg.input);
          return;
        case "log":
          log.log(msg.level, "plugin", msg.msg, msg.data);
          return;
      }
    });
    ws.on("close", () => {
      plugins.delete(ws);
      log.warn("plugin", "Plugin disconnected");
      if (plugins.size === 0) engine.setPlugin(false);
    });
    ws.on("error", (e) => log.warn("plugin", `socket error: ${e.message}`));
  }

  function onGui(ws: WebSocket) {
    guis.add(ws);
    send(ws, { type: "state", state: engine.state() });
    send(ws, catalogMsg());
    send(ws, { type: "layout", layout: engine.getLayout() });
    send(ws, { type: "log-history", entries: log.history().slice(-400) });
    send(ws, { type: "vars", vars: engine.snapshotVars(), full: true });
    for (const [slot, { svg, controlId }] of lastIcons) send(ws, { type: "icon", slot, svg, controlId });
    ws.on("message", (raw) => {
      try {
        void onGuiMessage(ws, JSON.parse(String(raw)) as GuiToBridge);
      } catch (e) {
        log.error("gui", `Bad GUI message: ${(e as Error).message}`);
      }
    });
    ws.on("close", () => guis.delete(ws));
  }

  async function reloadCatalog() {
    const cat = loadCatalog(d.catalogDir, d.dataDir, log);
    engine.setCatalog(cat);
  }

  async function onGuiMessage(ws: WebSocket, msg: GuiToBridge) {
    switch (msg.type) {
      case "get-state":
        send(ws, { type: "state", state: engine.state() });
        send(ws, { type: "vars", vars: engine.snapshotVars(), full: true });
        return;
      case "set-page":
        engine.goPage(msg.page);
        return;
      case "save-layout": {
        const prob = layoutProblem(msg.layout);
        if (prob) {
          log.error("gui", `Layout rejected: ${prob}`);
          return;
        }
        saveLayout(d.dataDir, msg.layout);
        engine.setLayout(msg.layout);
        log.info("gui", `Layout '${msg.layout.name}' saved`);
        return;
      }
      case "save-control": {
        const c = msg.control as ControlDef;
        if (!c || typeof c.id !== "string" || !c.id) {
          log.error("gui", "Control rejected: missing id");
          return;
        }
        const safe = basename(String(msg.file || "user.json")).replace(/[^A-Za-z0-9._-]/g, "_");
        const p = saveUserControl(d.dataDir, c, safe.endsWith(".json") ? safe : `${safe}.json`);
        log.info("gui", `Control ${c.id} saved to ${p}`);
        await reloadCatalog();
        return;
      }
      case "delete-control":
        log.info("gui", `Delete user control ${msg.id}: ${deleteUserControl(d.dataDir, msg.id)}`);
        await reloadCatalog();
        return;
      case "set-var":
        try {
          await engine.writeVar(msg.name, msg.value);
        } catch (e) {
          log.error("gui", `Write failed: ${(e as Error).message}`);
        }
        return;
      case "fire-action":
        await engine.runActions([msg.action as never], msg.control ? engine.getControl(msg.control) : undefined);
        return;
      case "simulate-input": {
        const slot = engine.slotById(msg.slot);
        if (!slot) return log.warn("gui", `simulate-input: no slot ${msg.slot}`);
        engine.handleInput(slot.context, msg.input);
        return;
      }
      case "watch-var":
        engine.watchVar(msg.name, msg.unit);
        return;
      case "unwatch-var":
        engine.unwatchVar(msg.name);
        return;
      case "clear-log":
        log.clear();
        toGuis({ type: "log-history", entries: [] });
        return;
      case "set-sim": {
        const mode = msg.mode === "auto" ? "simconnect" : msg.mode;
        log.info("gui", `Switching simulator backend to ${mode}`);
        engine.switchSim(d.makeSim(mode));
        return;
      }
      case "save-settings": {
        for (const [k, v] of Object.entries(msg.settings)) {
          const cur = (engine.settings as unknown as Record<string, unknown>)[k];
          if (cur === undefined || typeof cur !== typeof v) continue;
          if (typeof v === "number" && !(Number.isFinite(v) && v >= 0 && v <= 600000)) continue;
          if (k === "keyOrder" && v !== "row-major" && v !== "col-major") continue;
          (engine.settings as unknown as Record<string, unknown>)[k] = v;
        }
        d.saveSettings(engine.settings);
        log.info("gui", "Settings saved", engine.settings);
        engine.emitState();
        return;
      }
      case "watch-all":
        engine.subscribeEverything();
        return;
      case "reset-layout":
        engine.resetLayoutToAuto();
        return;
      case "assign-slot": {
        const slot = engine.slotById(msg.slot);
        if (!slot) return log.warn("gui", `assign-slot: no slot ${msg.slot}`);
        engine.setSlotFixedControl(slot.context, msg.controlId ?? undefined);
        toPlugins({ type: "settings", context: slot.context, settings: { control: msg.controlId ?? "" } });
        return;
      }
    }
  }

  http.listen(d.port, d.host, () => log.info("server", `Bridge listening on http://${d.host}:${d.port} (GUI), ws://${d.host}:${d.port}/plugin`));
  http.on("error", (e: NodeJS.ErrnoException) => {
    log.error("server", `Cannot listen on ${d.host}:${d.port}: ${e.code ?? e.message}`);
    if (e.code === "EADDRINUSE") log.error("server", "Another bridge is already running. Close it or use --port.");
    process.exitCode = 1;
  });

  void DEFAULT_SETTINGS;
  return {
    server: http,
    close: () => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      http.close();
      http.closeAllConnections?.();
    },
  };
}
