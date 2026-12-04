import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { Logger } from "../src/logger.js";
import { loadCatalog } from "../src/catalog.js";
import { DEFAULT_SETTINGS, Engine } from "../src/engine.js";
import { MockAdapter } from "../src/sim/mock.js";
import type { SlotInfo } from "@a32nx-d200x/shared";

const here = dirname(fileURLToPath(import.meta.url));
const catalogDir = join(here, "..", "..", "..", "catalog");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const log = new Logger(null, "error");
  const sim = new MockAdapter(log);
  const dataDir = mkdtempSync(join(tmpdir(), "d200x-"));
  const catalog = loadCatalog(catalogDir, dataDir, log);
  const engine = new Engine(log, sim, catalog, null, { ...DEFAULT_SETTINGS, doublePressMs: 60, flashMs: 5000 });
  const icons = new Map<string, string>();
  engine.on("icon", (slot: SlotInfo, svg: string) => icons.set(slot.id, svg));
  engine.start();
  const mk = (id: string, controller: "Keypad" | "Encoder"): SlotInfo => ({
    id,
    controller,
    context: `ctx-${id}`,
    active: true,
    rawKey: id,
  });
  return { engine, sim, icons, mk, log };
}
const get = (sim: MockAdapter, n: string) => (sim as unknown as { vals: Map<string, number> }).vals.get(`L:${n}`);

test("catalog loads without problems", () => {
  const { engine } = setup();
  assert.ok(engine.allControls().length >= 35);
  assert.deepEqual(engine.getCatalog().problems, []);
  engine.stop();
});

test("auto layout puts FCU knobs on dial slots and renders icons", async () => {
  const { engine, mk, icons } = setup();
  for (let c = 0; c < 5; c++) for (let r = 0; r < 3; r++) engine.registerSlot(mk(`k${c}_${r}`, "Keypad"));
  for (let i = 0; i < 3; i++) engine.registerSlot(mk(`d${i}`, "Encoder"));
  engine.goPage("glareshield-fcu-1");
  await sleep(120);
  assert.ok(icons.get("d0")?.includes("<svg"), "dial 0 has an icon");
  const st = engine.state();
  assert.equal(st.slots.find((s) => s.id === "d0")?.controlId, "fcu.spd");
  assert.equal(st.slots.find((s) => s.id === "d1")?.controlId, "fcu.hdg");
  assert.equal(st.slots.find((s) => s.id === "d2")?.controlId, "fcu.alt");
  engine.stop();
});

test("rotate sends INC/DEC and icon follows sim state", async () => {
  const { engine, sim, mk, icons } = setup();
  for (const id of ["d0", "d1", "d2"]) engine.registerSlot(mk(id, "Encoder"));
  engine.goPage("glareshield-fcu-1");
  await sleep(100);
  const before = get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_VALUE")!;
  engine.handleInput("ctx-d1", { kind: "rotate", dir: "right", held: false });
  engine.handleInput("ctx-d1", { kind: "rotate", dir: "right", held: false });
  engine.handleInput("ctx-d1", { kind: "rotate", dir: "left", held: false });
  await sleep(100);
  assert.equal(get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_VALUE"), before + 1);
  assert.ok(icons.get("d1")!.includes(`>0${before + 1}<`), "icon shows new heading");
  engine.stop();
});

test("single press = PUSH (managed), double press = PULL (selected)", async () => {
  const { engine, sim, mk } = setup();
  for (const id of ["d0", "d1", "d2"]) engine.registerSlot(mk(id, "Encoder"));
  engine.goPage("glareshield-fcu-1");
  await sleep(100);
  const click = () => {
    engine.handleInput("ctx-d1", { kind: "dialdown" });
    engine.handleInput("ctx-d1", { kind: "dialup" });
  };
  click();
  assert.equal(get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED"), 0, "push is delayed until the double-press window passes");
  await sleep(120);
  assert.equal(get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED"), 1, "single press -> managed");
  click();
  await sleep(10);
  click();
  await sleep(120);
  assert.equal(get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED"), 0, "double press -> pull -> selected");
  engine.stop();
});

test("key press-and-hold sends press then release (momentary semantics)", async () => {
  const { engine, sim, mk } = setup();
  engine.registerSlot(mk("k0_0", "Keypad"));
  const cat = engine.getCatalog();
  cat.controls.set("test.mom", {
    source: "user",
    file: "t",
    control: {
      id: "test.mom",
      panel: "t",
      label: "mom",
      input: "key",
      vars: {},
      icon: { kind: "pb", legend: ["M"] },
      inputs: {
        press: [{ type: "lvar", name: "TEST_MOM", op: "set", value: 1 }],
        release: [{ type: "lvar", name: "TEST_MOM", op: "set", value: 0 }],
      },
      confidence: "guess",
    },
  });
  engine.setCatalog(cat);
  engine.setSlotFixedControl("ctx-k0_0", "test.mom");
  engine.handleInput("ctx-k0_0", { kind: "keydown" });
  await sleep(20);
  assert.equal(get(sim, "TEST_MOM"), 1);
  await sleep(150);
  assert.equal(get(sim, "TEST_MOM"), 1, "stays pressed while held");
  engine.handleInput("ctx-k0_0", { kind: "keyup" });
  await sleep(20);
  assert.equal(get(sim, "TEST_MOM"), 0);
  engine.stop();
});

test("page navigation via nav controls", async () => {
  const { engine, mk } = setup();
  for (let c = 0; c < 5; c++) for (let r = 0; r < 3; r++) engine.registerSlot(mk(`k${c}_${r}`, "Keypad"));
  const start = engine.getPage();
  const next = engine.state().slots.find((s) => s.ordinal === 14)!;
  assert.equal(engine.resolve(next), "nav.next");
  engine.handleInput(next.context, { kind: "keydown" });
  engine.handleInput(next.context, { kind: "keyup" });
  await sleep(20);
  assert.notEqual(engine.getPage(), start);
  engine.stop();
});

function momentary(engine: Engine, extra: Record<string, unknown> = {}) {
  const cat = engine.getCatalog();
  cat.controls.set("test.mom2", {
    source: "user",
    file: "t",
    control: {
      id: "test.mom2",
      panel: "t",
      label: "mom2",
      input: "key",
      vars: {},
      icon: { kind: "pb", legend: ["M"] },
      inputs: {
        press: [{ type: "lvar", name: "TEST_PRESS", op: "set", value: 1 }],
        release: [{ type: "lvar", name: "TEST_PRESS", op: "set", value: 0 }],
        ...extra,
      },
      confidence: "guess",
    },
  });
  engine.setCatalog(cat);
}

test("key-up goes to the control that got the key-down even after a page change", async () => {
  const { engine, sim, mk } = setup();
  engine.registerSlot(mk("k0_0", "Keypad"));
  momentary(engine);
  engine.setSlotFixedControl("ctx-k0_0", "test.mom2");
  engine.handleInput("ctx-k0_0", { kind: "keydown" });
  await sleep(20);
  engine.setSlotFixedControl("ctx-k0_0", undefined); // slot now shows something else
  engine.handleInput("ctx-k0_0", { kind: "keyup" });
  await sleep(20);
  assert.equal(get(sim, "TEST_PRESS"), 0, "release must reach the control that was pressed");
  engine.stop();
});

test("long press on a momentary control still sends release", async () => {
  const { engine, sim, mk } = setup();
  engine.settings.longPressMs = 40;
  engine.registerSlot(mk("k0_0", "Keypad"));
  momentary(engine, { long: [{ type: "lvar", name: "TEST_LONG", op: "set", value: 1 }] });
  engine.setSlotFixedControl("ctx-k0_0", "test.mom2");
  engine.handleInput("ctx-k0_0", { kind: "keydown" });
  await sleep(120);
  assert.equal(get(sim, "TEST_LONG"), 1);
  engine.handleInput("ctx-k0_0", { kind: "keyup" });
  await sleep(20);
  assert.equal(get(sim, "TEST_PRESS"), 0, "button must not stay pressed");
  engine.stop();
});

test("press-and-turn on a knob does not fire push on release", async () => {
  const { engine, sim, mk } = setup();
  for (const id of ["d0", "d1", "d2"]) engine.registerSlot(mk(id, "Encoder"));
  engine.goPage("glareshield-fcu-1");
  await sleep(100);
  engine.handleInput("ctx-d1", { kind: "dialdown" });
  engine.handleInput("ctx-d1", { kind: "rotate", dir: "right", held: true });
  engine.handleInput("ctx-d1", { kind: "dialup" });
  await sleep(150);
  assert.equal(get(sim, "A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED"), 0, "no push after press-and-turn");
  engine.stop();
});

test("controls verified on a live sim are loaded as 'tested'", () => {
  const { engine } = setup();
  const tested = engine.allControls().filter((c) => c.confidence === "tested");
  assert.ok(tested.length >= 100, `expected >=100 tested controls, got ${tested.length}`);
  assert.ok(tested.some((c) => c.id === "ovhd.intlt.dome"));
  engine.stop();
});
