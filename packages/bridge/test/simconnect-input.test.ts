import { test } from "node:test";
import assert from "node:assert/strict";
import { Logger } from "../src/logger.js";
import { SimConnectAdapter } from "../src/sim/simconnect.js";

function adapter() {
  const sent: { hash: bigint; value: number }[] = [];
  const a = new SimConnectAdapter(new Logger(null, "error")) as unknown as Record<string, any>;
  a.handle = { setInputEvent: (hash: bigint, value: number) => (sent.push({ hash, value }), 1) };
  a.sc = {};
  a.inputEvents = new Map([
    ["a32nx_ped_ecp_eng_pb", 11n],
    ["a32nx_ovh_lights_nav_logo_sw", 22n],
  ]);
  a.inputEventNames = ["A32NX_PED_ECP_ENG_PB", "A32NX_OVH_LIGHTS_NAV_LOGO_SW"];
  return { a: a as unknown as SimConnectAdapter, raw: a, sent };
}

test("B: events: sim enumerates base names, catalog uses _Push/_Release/_Inc/_Dec", async () => {
  const { a, raw, sent } = adapter();
  await a.fire("B:A32NX_PED_ECP_ENG_PB_Push", undefined);
  await a.fire("B:A32NX_PED_ECP_ENG_PB_Release", undefined);
  assert.deepEqual(sent, [{ hash: 11n, value: 1 }, { hash: 11n, value: 0 }]);
  raw.lastValues.set("B:A32NX_OVH_LIGHTS_NAV_LOGO_SW", 1);
  await a.fire("B:A32NX_OVH_LIGHTS_NAV_LOGO_SW_Inc", undefined);
  await a.fire("B:A32NX_OVH_LIGHTS_NAV_LOGO_SW_Dec", undefined);
  assert.deepEqual(sent.slice(2), [{ hash: 22n, value: 2 }, { hash: 22n, value: 0 }]);
  await assert.rejects(a.fire("B:DOES_NOT_EXIST_Push", undefined), /not found/);
});
