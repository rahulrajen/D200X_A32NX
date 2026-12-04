import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Logger } from "../src/logger.js";
import { SimConnectAdapter } from "../src/sim/simconnect.js";

/** Fake SimConnect handle: SetClientData only works for one (size, arrayCount) combination. */
function setup(goodSize: number | null, goodArr = 0) {
  const sent: { area: number; size: number; arr: number; text: string }[] = [];
  let sendId = 100;
  const h: any = new EventEmitter();
  for (const n of ["subscribeToSystemEvent", "clearDataDefinition", "requestDataOnSimObject", "clearClientDataDefinition", "addToClientDataDefinition", "mapClientDataNameToID", "enumerateInputEvents"])
    h[n] = () => ++sendId;
  h.setClientData = (area: number, _def: number, _flags: number, arr: number, size: number, buf: Buffer) => {
    const id = ++sendId;
    const text = buf.toString("latin1").replace(/\0.*$/s, "");
    sent.push({ area, size, arr, text });
    if (size !== goodSize || arr !== goodArr)
      setTimeout(() => h.emit("exception", { exception: 31, exceptionName: "OUT_OF_BOUNDS", sendId: id, index: 5 }), 5);
    return id;
  };
  const a = new SimConnectAdapter(new Logger(null, "error")) as any;
  a.sc = { SimConnectPeriod: { NEVER: 0 } };
  a.handle = h;
  a.mfSizes = [1024, 255];
  a.attach(h);
  return { a: a as SimConnectAdapter, raw: a, sent };
}

test("MobiFlight: negotiates message size / array count until commands stop raising exceptions", async () => {
  const { a, raw, sent } = setup(255, 0);
  await a.calc("(>H:A320_Neo_ATC_BTN_1)");
  assert.equal(raw.mfState, "ready");
  assert.equal(raw.mfSize, 255);
  assert.equal(raw.mfArray, 0);
  const last = sent[sent.length - 1];
  assert.equal(last.text, "MF.SimVars.Set.(>H:A320_Neo_ATC_BTN_1)");
  assert.equal(last.size, 255);
});

test("MobiFlight: reports unavailable after all combinations fail, then fails fast", async () => {
  const { a, raw } = setup(null);
  await assert.rejects(a.calc("(>H:X)"), /not available/);
  assert.equal(raw.mfState, "unavailable");
  const t = Date.now();
  await assert.rejects(a.calc("(>H:X)"), /not available/);
  assert.ok(Date.now() - t < 100, "second call must fail immediately");
});
