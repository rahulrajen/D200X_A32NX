import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { Logger } from "../src/logger.js";
import { layoutProblem, loadCatalog } from "../src/catalog.js";
import { DEFAULT_SETTINGS, Engine } from "../src/engine.js";
import { MockAdapter } from "../src/sim/mock.js";
import { startServer } from "../src/server.js";

const here = dirname(fileURLToPath(import.meta.url));
const catalogDir = join(here, "..", "..", "..", "catalog");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function open(url: string, origin?: string): Promise<"open" | "rejected"> {
  return new Promise((res) => {
    const ws = new WebSocket(url, origin ? { origin } : undefined);
    ws.on("open", () => {
      ws.close();
      res("open");
    });
    ws.on("error", () => res("rejected"));
    ws.on("unexpected-response", (_req, r) => {
      r.destroy();
      ws.terminate();
      res("rejected");
    });
  });
}

test("server: origin/host checks, layout validation, file name sanitising", async () => {
  const log = new Logger(null, "error");
  const dataDir = mkdtempSync(join(tmpdir(), "d200x-srv-"));
  const engine = new Engine(log, new MockAdapter(log), loadCatalog(catalogDir, dataDir, log), null, { ...DEFAULT_SETTINGS });
  engine.start();
  const port = 17900 + Math.floor(Math.random() * 90);
  const srv = startServer({
    engine, log, port, host: "127.0.0.1", publicDir: dataDir, catalogDir, dataDir, version: "test",
    makeSim: () => new MockAdapter(log), saveSettings: () => undefined,
  });
  await sleep(150);
  const base = `ws://127.0.0.1:${port}`;
  assert.equal(await open(`${base}/gui`), "open", "no Origin (native client) allowed");
  assert.equal(await open(`${base}/gui`, `http://127.0.0.1:${port}`), "open", "own origin allowed");
  assert.equal(await open(`${base}/gui`, "http://evil.example"), "rejected", "foreign origin rejected");
  assert.equal(await open(`${base}/plugin`, "https://evil.example"), "rejected");
  assert.equal(await open(`${base}/other`), "rejected");

  // bad layout is rejected and never persisted; traversal file names are neutralised
  const ws = new WebSocket(`${base}/gui`);
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "save-layout", layout: { version: 1, name: "bad" } }));
  ws.send(JSON.stringify({ type: "save-control", file: "../../evil", control: { id: "x.y", panel: "p", label: "l", input: "key", vars: {}, icon: { kind: "pb", legend: ["X"] }, inputs: {}, confidence: "guess" } }));
  await sleep(300);
  assert.ok(!existsSync(join(dataDir, "layout.json")), "invalid layout must not be written");
  assert.ok(existsSync(join(dataDir, "controls", "evil.json")), "file name reduced to a safe basename inside data/controls");
  assert.ok(!existsSync(join(dataDir, "..", "evil.json")));
  ws.close();
  engine.stop();
  srv.close();
});

test("layoutProblem", () => {
  assert.match(layoutProblem({}) ?? "", /no pages/);
  assert.match(layoutProblem({ pages: [{ id: "a", slots: {} }, { id: "a", slots: {} }] }) ?? "", /duplicate/);
  assert.equal(layoutProblem({ version: 1, name: "ok", startPage: "a", pages: [{ id: "a", slots: { "key:0": "x" } }] }), null);
});
