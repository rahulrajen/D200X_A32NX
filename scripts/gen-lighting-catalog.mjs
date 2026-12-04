// Completeness additions to the control catalog (lighting, brightness knobs, temperature selectors,
// EFIS mode/range/navaid/baro-unit, ISIS, RMP, rudder trim reset) and corrections to the exterior
// lighting + wiper controls. Idempotent: re-running replaces the same ids.
//
//   node scripts/gen-lighting-catalog.mjs
//
// Sources: FBW A320_NEO_INTERIOR.xml / A32NX_Interior_*.xml (flybywiresim/aircraft master) and
// docs/a320-simvars.md. Multi-parameter K:2 events are sent with `param` followed by `params`,
// in the SAME ORDER the model pushes them in `a b (>K:2:EVENT)` (first pushed = param).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "catalog", "controls");
const L = (n) => `L:${n}`;
const A = (name, unit) => ({ name: `A:${name}`, unit });
const ev = (name, param, params) => ({ type: "event", name, ...(param !== undefined ? { param } : {}), ...(params ? { params } : {}) });
const lset = (name, value) => ({ type: "lvar", name: L(name), op: "set", value });
const calc = (code) => ({ type: "calc", code });
const iff = (cond, then, els) => ({ type: "if", cond, then, ...(els ? { else: els } : {}) });
const write = (file, arr) => writeFileSync(join(dir, file), JSON.stringify(arr, null, 2));

// ------------------------------------------------------------------------------------------------
// 1. INT LT: dome, overhead integral light
// ------------------------------------------------------------------------------------------------
const domeSet = (pct) => [ev("CABIN_LIGHTS_SET", pct > 0 ? 1 : 0), ev("LIGHT_POTENTIOMETER_SET", 7, [pct])];
const domeVars = { pot: A("LIGHT POTENTIOMETER:7", "Percent") };
const domeNote =
  "FBW A320_NEO_INTERIOR.xml 'INT LT DOME' (ASOBO_GT_Switch_3States): BRT = cabin light on + potentiometer 7 at 100 %, DIM = on + 20 %, OFF = off + 0 %. State read from A:LIGHT POTENTIOMETER:7 (the template's STATE tests). The model sets the cabin switch with K:2:CABIN_LIGHTS_SET; plain K:CABIN_LIGHTS_SET is used here, so if the lamp does not follow, the potentiometer event alone (LIGHT_POTENTIOMETER_7_SET, taken verbatim from FBW) still sets the brightness.";
const dome = [
  {
    id: "ovhd.intlt.dome",
    panel: "Overhead / INT LT",
    label: "DOME light",
    input: "both",
    vars: domeVars,
    icon: { kind: "selector", legend: ["DOME"], positions: ["BRT", "DIM", "OFF"], position: "pot >= 60 ? 0 : (pot >= 10 ? 1 : 2)" },
    inputs: {
      press: [iff("pot >= 60", domeSet(20), [iff("pot >= 10", domeSet(0), domeSet(100))])],
      cw: [iff("pot >= 60", domeSet(20), [iff("pot >= 10", domeSet(0))])],
      ccw: [iff("pot < 10", domeSet(20), [iff("pot < 60", domeSet(100))])],
    },
    confidence: "source",
    notes: domeNote,
  },
  ...[
    ["brt", "BRT", 100, "pot >= 60"],
    ["dim", "DIM", 20, "pot >= 10 && pot < 60"],
    ["off", "OFF", 0, "pot < 10"],
  ].map(([k, name, pct, lit]) => ({
    id: `ovhd.intlt.dome_${k}`,
    panel: "Overhead / INT LT",
    label: `DOME ${name}`,
    input: "key",
    vars: domeVars,
    icon: { kind: "fcu-button", legend: ["DOME", name], lights: [{ pos: "single", label: "", color: k === "off" ? "white" : "amber", on: lit }] },
    inputs: { press: domeSet(pct) },
    confidence: "source",
    notes: `Direct key for DOME ${name}. ${domeNote}`,
  })),
];

// stepless brightness potentiometers (FBW_Stepless_Potentiometer, A:LIGHT POTENTIOMETER:n, K:LIGHT_POTENTIOMETER_n_SET)
const bright = (id, panel, label, legend, pot, notes, confidence = "source") => ({
  id,
  panel,
  label,
  input: "dial",
  vars: { v: A(`LIGHT POTENTIOMETER:${pot}`, "Percent") },
  icon: { kind: "fcu-knob", legend, value: { expr: "v", format: "%d", unit: "%" } },
  inputs: {
    cw: [ev("LIGHT_POTENTIOMETER_SET", pot, ["min(100, v + 5)"])],
    ccw: [ev("LIGHT_POTENTIOMETER_SET", pot, ["max(0, v - 5)"])],
    push: [ev("LIGHT_POTENTIOMETER_SET", pot, ["v > 0 ? 0 : 100"])],
  },
  confidence,
  notes: `Stepless brightness knob, potentiometer ${pot} (FBW_Stepless_Potentiometer in A320_NEO_INTERIOR.xml). Rotate = +/-5 %, press = off/100 %. ${notes}`,
});
const intlt = bright("ovhd.intlt.integ", "Overhead / INT LT", "OVHD INTEG LT", ["OVHD", "INTEG"], 86, "Overhead integral lights knob (KNOB_OVHD_INTLT_BRT).");
const cockpit = [
  bright("lt.panel_integ", "Lighting / Cockpit", "PANEL INTEG LT", ["PANEL", "INTEG"], 85, "LIGHTING_Knob_Panel (A320_NEO_INTERIOR.xml). Label inferred from the FBW node name/tooltip."),
  bright("lt.glare_integ", "Lighting / Cockpit", "GLARESHIELD LT", ["GLARE", "SHIELD"], 83, "LIGHTING_Knob_Glareshield (generic light knob tooltip). Label inferred.", "guess"),
  bright("lt.glare_panel", "Lighting / Cockpit", "GLARESHIELD PANEL LT", ["GLARE", "PANEL"], 84, "LIGHTING_Knob_Glareshield_2 (panel knob tooltip). Label inferred.", "guess"),
  bright("lt.flood_main_1", "Lighting / Cockpit", "MAIN PANEL FLOOD 1", ["FLOOD", "MAIN 1"], 10, "LIGHTING_Knob_Glareshield_1 (main panel flood tooltip). Which side it is on is inferred."),
  bright("lt.flood_main_2", "Lighting / Cockpit", "MAIN PANEL FLOOD 2", ["FLOOD", "MAIN 2"], 11, "LIGHTING_Knob_Glareshield_4 (main panel flood tooltip). Which side it is on is inferred."),
  bright("lt.pedestal", "Lighting / Cockpit", "PEDESTAL FLOOD", ["PED", "FLOOD"], 76, "LIGHTING_Knob_Pedestal."),
  bright("lt.fcu_display", "Lighting / Cockpit", "FCU DISPLAY BRT", ["FCU", "DISPLAY"], 87, "LIGHTING_Knob_Glareshield_3 (FD/FCU display brightness tooltip)."),
];
const displays = [
  bright("lt.pfd_l", "Lighting / Displays", "PFD BRT CAPT", ["PFD", "CAPT"], 88, "KNOB_EFIS_CS_PFD (LIGHTING_KNOB_L_PFD)."),
  bright("lt.nd_l", "Lighting / Displays", "ND BRT CAPT", ["ND", "CAPT"], 89, "KNOB_EFIS_CS_ND_SMALL (LIGHTING_KNOB_L_ND)."),
  bright("lt.wxr_l", "Lighting / Displays", "WX/TERR BRT CAPT", ["WX/TERR", "CAPT"], 94, "KNOB_EFIS_CS_ND (left WX/TERR brightness)."),
  bright("lt.pfd_r", "Lighting / Displays", "PFD BRT F/O", ["PFD", "F/O"], 90, "KNOB_EFIS_FO_PFD (LIGHTING_KNOB_R_PFD)."),
  bright("lt.nd_r", "Lighting / Displays", "ND BRT F/O", ["ND", "F/O"], 91, "KNOB_EFIS_FO_ND_SMALL (LIGHTING_KNOB_R_ND)."),
  bright("lt.wxr_r", "Lighting / Displays", "WX/TERR BRT F/O", ["WX/TERR", "F/O"], 95, "KNOB_EFIS_FO_ND (right WX/TERR brightness)."),
  bright("lt.ecam_upper", "Lighting / Displays", "UPPER ECAM BRT", ["ECAM", "UPPER"], 92, "KNOB_ECAM_UPPER."),
  bright("lt.ecam_lower", "Lighting / Displays", "LOWER ECAM BRT", ["ECAM", "LOWER"], 93, "KNOB_ECAM_LOWER."),
];
write("lighting.json", [...dome, intlt, ...cockpit, ...displays]);

// ------------------------------------------------------------------------------------------------
// 2. EXT LT + wipers: corrections to ovhd-ice-lights.json and new nose / rwy turn off controls
// ------------------------------------------------------------------------------------------------
const iceFile = join(dir, "ovhd-ice-lights.json");
const ice = JSON.parse(readFileSync(iceFile, "utf8"));
const upsert = (c) => {
  const i = ice.findIndex((x) => x.id === c.id);
  if (i >= 0) ice[i] = c;
  else ice.push(c);
};
const orderNote =
  "K:2: multi-parameter events: `param` then `params` are in the order the FBW model pushes them (e.g. FBW's `1 r (>K:2:TAXI_LIGHTS_SET)` = index 1, then value). If the lamp does not react, try swapping param and params[0] in the GUI control editor.";

// nose: OFF / TAXI / T.O  (ASOBO_LIGHTING_Switch_Light_Landing_Template, TYPE TwoSimvars, LANDING:1 + TAXI:1)
const noseSet = (landing, taxi) => [ev("LANDING_LIGHTS_SET", landing, [1]), ev("TAXI_LIGHTS_SET", taxi, [1])];
const NOSE_TO = noseSet(1, 1);
const NOSE_TAXI = noseSet(0, 1);
const NOSE_OFF = noseSet(0, 0);
upsert({
  id: "ovhd.extlt.nose",
  panel: "Overhead / EXT LT",
  label: "NOSE light (T.O / TAXI / OFF)",
  input: "both",
  vars: { ldg: A("LIGHT LANDING:1", "Bool"), taxi: A("LIGHT TAXI:1", "Bool") },
  icon: { kind: "selector", legend: ["NOSE"], positions: ["T.O", "TAXI", "OFF"], position: "ldg ? 0 : (taxi ? 1 : 2)" },
  inputs: {
    press: [iff("ldg", NOSE_TAXI, [iff("taxi", NOSE_OFF, NOSE_TO)])],
    cw: [iff("ldg", NOSE_TAXI, [iff("taxi", NOSE_OFF)])],
    ccw: [iff("!taxi && !ldg", NOSE_TAXI, [iff("taxi && !ldg", NOSE_TO)])],
  },
  confidence: "source",
  notes: `FBW 'EXT LT NOSE TAXI/TO': tooltips pos0 = T.O (landing + taxi), pos1 = TAXI, pos2 = OFF; simvars LIGHT LANDING:1 and LIGHT TAXI:1. ${orderNote}`,
});

const landing = (side, index) => ({
  id: `ovhd.extlt.land${side.toLowerCase()}`,
  panel: "Overhead / EXT LT",
  label: `LAND ${side} (ON / OFF)`,
  input: "both",
  vars: { on: A(`LIGHT LANDING:${index}`, "Bool") },
  icon: { kind: "switch", legend: ["LAND", side], positions: ["ON", "OFF"], position: "on ? 0 : 1" },
  inputs: {
    press: [ev("LANDING_LIGHTS_SET", "on ? 0 : 1", [index])],
    cw: [ev("LANDING_LIGHTS_SET", 0, [index])],
    ccw: [ev("LANDING_LIGHTS_SET", 1, [index])],
  },
  confidence: "guess",
  notes: `FBW_Airbus_LIGHTING_Switch_Light_Landing_Template, TYPE Retractable, SIMVAR_INDEX ${index} (positions OFF / ON / RETRACT). Only ON and OFF can be driven: the RETRACT position is the Asobo template's animation/retraction state and has no public event. Replaces the earlier K:LANDING_LIGHTS_TOGGLE mapping, which toggled both lights at once. ${orderNote}`,
});
upsert(landing("L", 2));
upsert(landing("R", 3));

upsert({
  id: "ovhd.extlt.rwy",
  panel: "Overhead / EXT LT",
  label: "RWY TURN OFF",
  input: "key",
  vars: { on: A("LIGHT TAXI:2", "Bool") },
  icon: { kind: "switch", legend: ["RWY", "TURN OFF"], positions: ["ON", "OFF"], position: "on ? 0 : 1" },
  inputs: {
    press: [ev("TAXI_LIGHTS_SET", "on ? 0 : 1", [2]), ev("TAXI_LIGHTS_SET", "on ? 0 : 1", [3])],
    cw: [ev("TAXI_LIGHTS_SET", 0, [2]), ev("TAXI_LIGHTS_SET", 0, [3])],
    ccw: [ev("TAXI_LIGHTS_SET", 1, [2]), ev("TAXI_LIGHTS_SET", 1, [3])],
  },
  confidence: "guess",
  notes: `FBW 'EXT LT RWY TURN OFF' (FBW_Switch_LeftClick_MouseWheel, SIMVAR LIGHT TAXI, TOGGLE_EVENT TAXI_LIGHTS_SET); the template's two simvar indices are not given in the XML, indices 2 and 3 (the two turn-off lights, nose taxi light is index 1) are inferred. ${orderNote}`,
});

// strobe: keep the toggle that works on the sim PC, make the legend/positions honest
upsert({
  id: "ovhd.extlt.strobe",
  panel: "Overhead / EXT LT",
  label: "STROBE (ON / OFF)",
  input: "both",
  vars: { on: A("LIGHT STROBE:0", "Bool") },
  icon: { kind: "switch", legend: ["STROBE"], positions: ["ON", "OFF"], position: "on ? 0 : 1" },
  inputs: {
    press: [ev("STROBES_TOGGLE")],
    cw: [iff("on", [ev("STROBES_TOGGLE")])],
    ccw: [iff("!on", [ev("STROBES_TOGGLE")])],
  },
  confidence: "guess",
  notes:
    "FBW uses ASOBO_LIGHTING_Switch_Light_Strobe_Template TYPE=Auto: switch position var L:LIGHTING_STROBE_0 = 0 ON, 1 AUTO, 2 OFF (derived from the FBW sync conditions `(L:LIGHTING_STROBE_0) 2 <` and `== 2`). Only ON/OFF is reproduced here via K:STROBES_TOGGLE (confirmed working on the sim PC); the AUTO position cannot be selected from outside because the template's click code is not public, and the position var is not updated by K events.",
});
upsert({
  id: "ovhd.extlt.strobe_pos",
  panel: "Overhead / EXT LT",
  label: "STROBE switch position (read-only)",
  input: "key",
  vars: { pos: L("LIGHTING_STROBE_0") },
  icon: { kind: "selector", legend: ["STROBE", "SW POS"], positions: ["ON", "AUTO", "OFF"], position: "pos" },
  inputs: {},
  confidence: "source",
  notes: "Shows the 3-position strobe switch as the cockpit model sees it (L:LIGHTING_STROBE_0: 0 ON, 1 AUTO, 2 OFF). Display only; it is not updated when the strobes are changed through K events.",
});

// wipers (FBW_Airbus_Wiper_Knob in A32NX_Interior_Misc.xml, circuits 77/80, slow 75 %, fast 100 %)
const wiper = (side, circuit) => {
  const on = "on";
  const wiperSlow = [iff(`${on} == 0`, [ev("ELECTRICAL_CIRCUIT_TOGGLE", circuit)]), ev("ELECTRICAL_CIRCUIT_POWER_SETTING_SET", circuit, [75])];
  const wiperFast = [iff(`${on} == 0`, [ev("ELECTRICAL_CIRCUIT_TOGGLE", circuit)]), ev("ELECTRICAL_CIRCUIT_POWER_SETTING_SET", circuit, [100])];
  const wiperOff = [iff(on, [ev("ELECTRICAL_CIRCUIT_TOGGLE", circuit)])];
  const pos = "on == 0 ? 0 : (pct < 90 ? 1 : 2)";
  return {
    id: `ovhd.wiper.${side === "L" ? "left" : "right"}`,
    panel: "Overhead / WIPER",
    label: `WIPER ${side} (OFF / SLOW / FAST)`,
    input: "both",
    vars: { on: A(`CIRCUIT SWITCH ON:${circuit}`, "Bool"), pct: A(`CIRCUIT POWER SETTING:${circuit}`, "Percent") },
    icon: { kind: "selector", legend: ["WIPER", side], positions: ["OFF", "SLOW", "FAST"], position: pos },
    inputs: {
      press: [iff(`(${pos}) == 0`, wiperSlow, [iff(`(${pos}) == 1`, wiperFast, wiperOff)])],
      cw: [iff(`(${pos}) == 0`, wiperSlow, [iff(`(${pos}) == 1`, wiperFast)])],
      ccw: [iff(`(${pos}) == 2`, wiperSlow, [iff(`(${pos}) == 1`, wiperOff)])],
    },
    confidence: "source",
    notes: `FBW_Airbus_Wiper_Knob: circuit ${circuit}; OFF = ELECTRICAL_CIRCUIT_TOGGLE when on; SLOW/FAST = switch on, then \`75 or 100, ${circuit} (>K:2:ELECTRICAL_CIRCUIT_POWER_SETTING_SET)\` (power first, circuit second, as pushed by the model). ${orderNote}`,
  };
};
upsert(wiper("L", 77));
upsert(wiper("R", 80));
write("ovhd-ice-lights.json", ice);

// ------------------------------------------------------------------------------------------------
// 3. Temperature selectors (documented L vars, written like the model's SET_CODE)
// ------------------------------------------------------------------------------------------------
const temp = (id, zone, label, legend) => ({
  id,
  panel: "Overhead / AIR COND",
  label,
  input: "dial",
  vars: { v: L(`A32NX_OVHD_COND_${zone}_SELECTOR_KNOB`) },
  icon: { kind: "fcu-knob", legend, value: { expr: "v * 0.04 + 18", format: "%.0f", unit: "°C" } },
  inputs: {
    cw: [{ type: "lvar", name: L(`A32NX_OVHD_COND_${zone}_SELECTOR_KNOB`), op: "set", value: "min(300, v + 10)" }],
    ccw: [{ type: "lvar", name: L(`A32NX_OVHD_COND_${zone}_SELECTOR_KNOB`), op: "set", value: "max(0, v - 10)" }],
    push: [{ type: "lvar", name: L(`A32NX_OVHD_COND_${zone}_SELECTOR_KNOB`), op: "set", value: 150 }],
  },
  confidence: "doc",
  notes: `A32NX_OVHD_COND_${zone}_SELECTOR_KNOB (docs: °C = value * 0.04 + 18, FBW_AIRLINER_Aircond_Knob_Template range 0..300, SET_CODE writes the L var). Rotate = ~0.4 °C, press = 24 °C.`,
});
write("ovhd-air-temp.json", [
  temp("ovhd.air.temp_ckpt", "CKPT", "COCKPIT TEMP", ["CKPT", "TEMP"]),
  temp("ovhd.air.temp_fwd", "FWD", "FWD CABIN TEMP", ["FWD", "CABIN"]),
  temp("ovhd.air.temp_aft", "AFT", "AFT CABIN TEMP", ["AFT", "CABIN"]),
]);

// ------------------------------------------------------------------------------------------------
// 4. EFIS mode / range / navaid / baro unit (both sides)
// ------------------------------------------------------------------------------------------------
const efisExtra = [];
for (const [side, who] of [["L", "CAPT"], ["R", "F/O"]]) {
  const panel = `Glareshield / EFIS ${side === "L" ? "CAPT" : "F/O"}`;
  const s = side.toLowerCase();
  const modeVar = L(`A32NX_FCU_EFIS_${side}_EFIS_MODE`);
  const rangeVar = L(`A32NX_FCU_EFIS_${side}_EFIS_RANGE`);
  efisExtra.push({
    id: `efis.${s}.mode`,
    panel,
    label: `EFIS ${side} ND MODE`,
    input: "both",
    vars: { m: modeVar },
    icon: { kind: "selector", legend: ["ND", "MODE"], positions: ["LS", "VOR", "NAV", "ARC", "PLAN"], position: "m" },
    inputs: {
      press: [{ type: "lvar", name: modeVar, op: "set", value: "(m + 1) % 5" }],
      cw: [{ type: "lvar", name: modeVar, op: "set", value: "min(4, m + 1)" }],
      ccw: [{ type: "lvar", name: modeVar, op: "set", value: "max(0, m - 1)" }],
    },
    confidence: "doc",
    notes: `L:A32NX_FCU_EFIS_${side}_EFIS_MODE (docs: 0 ROSE ILS, 1 ROSE VOR, 2 ROSE NAV, 3 ARC, 4 PLAN). The model's knob writes this L var directly (SWITCH_POSITION_VAR in A32NX_Interior_EFIS.xml).`,
  });
  efisExtra.push({
    id: `efis.${s}.range`,
    panel,
    label: `EFIS ${side} ND RANGE`,
    input: "both",
    vars: { r: rangeVar },
    icon: { kind: "selector", legend: ["ND", "RANGE"], positions: ["10", "20", "40", "80", "160", "320"], position: "r" },
    inputs: {
      press: [{ type: "lvar", name: rangeVar, op: "set", value: "(r + 1) % 6" }],
      cw: [{ type: "lvar", name: rangeVar, op: "set", value: "min(5, r + 1)" }],
      ccw: [{ type: "lvar", name: rangeVar, op: "set", value: "max(0, r - 1)" }],
    },
    confidence: "doc",
    notes: `L:A32NX_FCU_EFIS_${side}_EFIS_RANGE (docs: 0=10 nm ... 5=320 nm). Written directly like the model's knob.`,
  });
  for (const n of [1, 2]) {
    const v = L(`A32NX_FCU_EFIS_${side}_NAVAID_${n}_MODE`);
    efisExtra.push({
      id: `efis.${s}.navaid${n}`,
      panel,
      label: `EFIS ${side} NAV AID ${n} (VOR / OFF / ADF)`,
      input: "both",
      vars: { n: v },
      icon: { kind: "switch", legend: ["NAV AID", String(n)], positions: ["VOR", "OFF", "ADF"], position: "n == 1 ? 0 : (n == 0 ? 1 : 2)" },
      inputs: {
        press: [{ type: "lvar", name: v, op: "set", value: "n == 1 ? 0 : (n == 0 ? 2 : 1)" }],
        cw: [{ type: "lvar", name: v, op: "set", value: "n == 1 ? 0 : 2" }],
        ccw: [{ type: "lvar", name: v, op: "set", value: "n == 2 ? 0 : 1" }],
      },
      confidence: "doc",
      notes: `L:A32NX_FCU_EFIS_${side}_NAVAID_${n}_MODE (docs: 0 NONE, 1 VOR, 2 ADF). FBW_AIRBUS_NAV_AID_SWITCH writes 1 / 0 / 2 for the left / off / right position.`,
    });
  }
  const unit = L(`A32NX_FCU_EFIS_${side}_BARO_IS_INHG`);
  const unitOther = L(`A32NX_FCU_EFIS_${side === "L" ? "R" : "L"}_BARO_IS_INHG`);
  efisExtra.push({
    id: `efis.${s}.baro_unit`,
    panel,
    label: `EFIS ${side} BARO UNIT (hPa / inHg)`,
    input: "key",
    vars: { u: unit },
    icon: { kind: "switch", legend: ["BARO", "UNIT"], positions: ["hPa", "inHg"], position: "u" },
    inputs: {
      press: [
        { type: "lvar", name: unit, op: "set", value: "u ? 0 : 1" },
        { type: "lvar", name: unitOther, op: "set", value: "u ? 0 : 1" },
      ],
    },
    confidence: "source",
    notes: `Toggles L:A32NX_FCU_EFIS_${side}_BARO_IS_INHG and copies the new value to the other side, as the model's AIRLINER_Switch_Baro_Selector does (A32NX_Interior_EFIS.xml).`,
  });
}
write("efis-extra.json", efisExtra);

// ------------------------------------------------------------------------------------------------
// 5. Pedestal: rudder trim reset; ISIS; RMP 1/2
// ------------------------------------------------------------------------------------------------
write("pedestal-extra.json", [
  {
    id: "ped.rudder_reset",
    panel: "Pedestal / HANDLING",
    label: "RUDDER TRIM RESET",
    input: "key",
    vars: { t: A("RUDDER TRIM PCT", "Percent") },
    icon: { kind: "fcu-button", legend: ["RUD TRIM", "RESET"] },
    inputs: { press: [ev("RUDDER_TRIM_RESET")] },
    confidence: "source",
    notes: "FBW_HANDLING_Knob_RudderTrim_Template: HANDLING_Push_RudderTrim_Reset runs (>K:RUDDER_TRIM_RESET).",
  },
]);

const isisBtn = (id, label, legend, cfg) => ({
  id: `ip.isis.${id}`,
  panel: "Instrument Panel / ISIS",
  label: `ISIS ${label}`,
  input: "key",
  vars: cfg.vars ?? {},
  icon: { kind: "fcu-button", legend, ...(cfg.lights ? { lights: cfg.lights } : {}) },
  inputs: cfg.inputs,
  confidence: "source",
  notes: `${cfg.notes} Uses the MobiFlight WASM module (H: event via calculator code); without it the press fails with a clear error in the GUI console.`,
});
const held = (name) => ({
  press: [calc(`1 (>H:A32NX_ISIS_${name}_PRESSED)`)],
  release: [calc(`1 (>H:A32NX_ISIS_${name}_RELEASED)`)],
});
write("isis-rmp.json", [
  isisBtn("bugs", "BUGS", ["ISIS", "BUGS"], {
    vars: { on: L("A32NX_ISIS_BUGS_ACTIVE") },
    lights: [{ pos: "single", label: "", color: "green", on: "on" }],
    inputs: { press: [calc("(>H:A32NX_ISIS_BUGS_PRESSED)")] },
    notes: "A32NX_ISIS_Push_Template: (>H:A32NX_ISIS_BUGS_PRESSED), state L:A32NX_ISIS_BUGS_ACTIVE (docs).",
  }),
  isisBtn("ls", "LS", ["ISIS", "LS"], {
    vars: { on: L("A32NX_ISIS_LS_ACTIVE") },
    lights: [{ pos: "single", label: "", color: "green", on: "on" }],
    inputs: { press: [calc("(>H:A32NX_ISIS_LS_PRESSED)")] },
    notes: "A32NX_ISIS_Push_Template: (>H:A32NX_ISIS_LS_PRESSED), state L:A32NX_ISIS_LS_ACTIVE (docs).",
  }),
  isisBtn("plus", "+", ["ISIS", "+"], { inputs: held("PLUS"), notes: "A32NX_ISIS_Push_Held_Template: 1 (>H:A32NX_ISIS_PLUS_PRESSED) / ..._RELEASED." }),
  isisBtn("minus", "-", ["ISIS", "-"], { inputs: held("MINUS"), notes: "A32NX_ISIS_Push_Held_Template: 1 (>H:A32NX_ISIS_MINUS_PRESSED) / ..._RELEASED." }),
  isisBtn("rst", "RST", ["ISIS", "RST"], { inputs: held("RST"), notes: "A32NX_ISIS_Push_Held_Template: 1 (>H:A32NX_ISIS_RST_PRESSED) / ..._RELEASED." }),
  {
    id: "ip.isis.baro",
    panel: "Instrument Panel / ISIS",
    label: "ISIS BARO knob",
    input: "dial",
    vars: {},
    icon: { kind: "fcu-knob", legend: ["ISIS", "BARO"], value: { expr: "0", format: "%d", dashes: "1", dashText: "ISIS" } },
    inputs: {
      cw: [calc("0 (>H:A32NX_ISIS_KNOB_CLOCKWISE)")],
      ccw: [calc("0 (>H:A32NX_ISIS_KNOB_ANTI_CLOCKWISE)")],
      press: [calc("0 (>H:A32NX_ISIS_KNOB_PRESSED)")],
    },
    confidence: "guess",
    notes: "FBW_ISIS_Knob_Template: rotation fires (>H:A32NX_ISIS_KNOB_CLOCKWISE / ..._ANTI_CLOCKWISE); the push event name A32NX_ISIS_KNOB_PRESSED is inferred from the template's handler. Needs the MobiFlight WASM module.",
  },
]);

const rmp = [];
const MODES = [
  ["VHF1", 1],
  ["VHF2", 2],
  ["VHF3", 3],
  ["HF1", 4],
  ["HF2", 5],
  ["AM", 11],
  ["NAV", 12],
  ["VOR", 6],
  ["ILS", 7],
  ["GLS", 8],
  ["MLS", 9],
  ["ADF", 10],
];
for (const side of ["L", "R"]) {
  const panel = `Pedestal / RMP ${side === "L" ? 1 : 2}`;
  const s = side.toLowerCase();
  rmp.push({
    id: `rmp.${s}.power`,
    panel,
    label: `RMP ${side === "L" ? 1 : 2} ON/OFF`,
    input: "key",
    vars: { on: L(`A32NX_RMP_${side}_TOGGLE_SWITCH`) },
    icon: { kind: "switch", legend: ["RMP", side === "L" ? "1" : "2"], positions: ["ON", "OFF"], position: "on ? 0 : 1" },
    inputs: { press: [{ type: "lvar", name: L(`A32NX_RMP_${side}_TOGGLE_SWITCH`), op: "toggle" }, calc(`(>H:A32NX_RMP_${side}_TOGGLE_SWITCH)`)] },
    confidence: "source",
    notes: `FBW_RMP_CONTROLS_Template: FBW_Switch_LeftClick_MouseWheel toggles L:A32NX_RMP_${side}_TOGGLE_SWITCH and also fires (>H:A32NX_RMP_${side}_TOGGLE_SWITCH). H: part needs MobiFlight WASM; if it is unavailable the toggle of the L var alone is still sent.`,
  });
  rmp.push({
    id: `rmp.${s}.transfer`,
    panel,
    label: `RMP ${side === "L" ? 1 : 2} TRANSFER`,
    input: "key",
    vars: {},
    icon: { kind: "fcu-button", legend: ["RMP", "<-->"] },
    inputs: { press: [calc(`(>H:A32NX_RMP_${side}_TRANSFER_BUTTON_PRESSED)`)] },
    confidence: "source",
    notes: "FBW_RMP_CONTROLS_Template transfer button. Needs the MobiFlight WASM module.",
  });
  for (const [name, id] of MODES)
    rmp.push({
      id: `rmp.${s}.${name.toLowerCase()}`,
      panel,
      label: `RMP ${side === "L" ? 1 : 2} ${name}`,
      input: "key",
      vars: { mode: L(`A32NX_RMP_${side}_SELECTED_MODE`) },
      icon: { kind: "fcu-button", legend: ["RMP", name], lights: [{ pos: "single", label: "", color: "green", on: `mode == ${id}` }] },
      inputs: { press: [calc(`(>H:A32NX_RMP_${side}_${name}_BUTTON_PRESSED)`)] },
      confidence: "source",
      notes: `FBW_RMP_MODE_BUTTON_AND_LED, MODE_ID ${id}: (>H:A32NX_RMP_${side}_${name}_BUTTON_PRESSED); lit when L:A32NX_RMP_${side}_SELECTED_MODE == ${id}. Needs the MobiFlight WASM module.`,
    });
  for (const [knob, label] of [["OUTER", "outer (MHz)"], ["INNER", "inner (kHz)"]])
    rmp.push({
      id: `rmp.${s}.knob_${knob.toLowerCase()}`,
      panel,
      label: `RMP ${side === "L" ? 1 : 2} ${label} knob`,
      input: "dial",
      vars: {},
      icon: { kind: "fcu-knob", legend: ["RMP", `${side === "L" ? 1 : 2} ${knob === "OUTER" ? "MHz" : "kHz"}`], value: { expr: "0", format: "%d", dashes: "1", dashText: knob === "OUTER" ? "MHz" : "kHz" } },
      inputs: {
        cw: [calc(`(>H:A32NX_RMP_${side}_${knob}_KNOB_TURNED_CLOCKWISE)`)],
        ccw: [calc(`(>H:A32NX_RMP_${side}_${knob}_KNOB_TURNED_ANTICLOCKWISE)`)],
      },
      confidence: "source",
      notes: `FBW_RMP_CONTROLS_Template ${knob} knob. Needs the MobiFlight WASM module.`,
    });
}
const isisFile = JSON.parse(readFileSync(join(dir, "isis-rmp.json"), "utf8"));
write("isis-rmp.json", [...isisFile, ...rmp]);

console.log("catalog additions written");
