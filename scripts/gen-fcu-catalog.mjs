// Generates catalog/controls/fcu.json and efis.json (Glareshield FCU / EFIS) from the
// FlyByWire A32NX documentation (a320-simvars.md / a320-events.md).
// Re-run with: node scripts/gen-fcu-catalog.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "catalog", "controls");
mkdirSync(out, { recursive: true });
const L = (n) => `L:${n}`;
const ev = (name, param) => ({ type: "event", name, ...(param !== undefined ? { param } : {}) });

const fcuButton = (id, label, legend, event, lightVar, color = "green", extra = {}) => ({
  id, panel: "Glareshield / FCU", label, input: "key",
  vars: lightVar ? { lit: L(lightVar) } : {},
  icon: { kind: "fcu-button", legend, ...(lightVar ? { lights: [{ pos: "single", label: "", color, on: "lit" }] } : {}) },
  inputs: { press: [ev(event)] },
  confidence: "doc",
  notes: `Event ${event}${lightVar ? `, light ${lightVar}` : ""} (docs: a320-events.md / a320-simvars.md).`,
  ...extra,
});

const fcu = [
  fcuButton("glare.ap1", "AP1", ["AP1"], "A32NX.FCU_AP_1_PUSH", "A32NX_FCU_AP_1_LIGHT_ON"),
  fcuButton("glare.ap2", "AP2", ["AP2"], "A32NX.FCU_AP_2_PUSH", "A32NX_FCU_AP_2_LIGHT_ON"),
  fcuButton("glare.athr", "A/THR", ["A/THR"], "A32NX.FCU_ATHR_PUSH", "A32NX_FCU_ATHR_LIGHT_ON"),
  fcuButton("glare.loc", "LOC", ["LOC"], "A32NX.FCU_LOC_PUSH", "A32NX_FCU_LOC_LIGHT_ON"),
  fcuButton("glare.appr", "APPR", ["APPR"], "A32NX.FCU_APPR_PUSH", "A32NX_FCU_APPR_LIGHT_ON"),
  fcuButton("glare.exped", "EXPED", ["EXPED"], "A32NX.FCU_EXPED_PUSH", "A32NX_FCU_EXPED_LIGHT_ON"),
  fcuButton("glare.spd_mach", "SPD/MACH", ["SPD", "MACH"], "A32NX.FCU_SPD_MACH_TOGGLE_PUSH", "A32NX_FCU_AFS_DISPLAY_MACH_MODE", "white"),
  fcuButton("glare.trk_fpa", "TRK/FPA", ["TRK", "FPA"], "A32NX.FCU_TRK_FPA_TOGGLE_PUSH", "A32NX_FCU_AFS_DISPLAY_TRK_FPA_MODE", "white"),
  fcuButton("glare.metric_alt", "METRIC ALT", ["METRIC", "ALT"], "A32NX.FCU_METRIC_ALT_TOGGLE_PUSH", null),
  fcuButton("glare.dir_to", "DIR TO", ["DIR", "TO"], "A32NX.FMGC_DIR_TO_TRIGGER", null),
  {
    id: "glare.alt_incr", panel: "Glareshield / FCU", label: "ALT increment 100/1000", input: "key",
    vars: { k: L("A32NX_FCU_ALT_INCREMENT_1000") },
    icon: { kind: "switch", legend: ["ALT", "INCR"], positions: ["100", "1000"], position: "k" },
    inputs: { press: [ev("A32NX.FCU_ALT_INCREMENT_TOGGLE")] },
    confidence: "doc", notes: "Event A32NX.FCU_ALT_INCREMENT_TOGGLE, state A32NX_FCU_ALT_INCREMENT_1000.",
  },
  fcuButton("glare.ap_disc", "AP disconnect", ["AP", "DISC"], "A32NX.FCU_AP_DISCONNECT_PUSH", null, "red", {
    notes: "Red sidestick AP disconnect (event A32NX.FCU_AP_DISCONNECT_PUSH).",
  }),
  fcuButton("glare.athr_disc", "A/THR disconnect", ["A/THR", "DISC"], "A32NX.FCU_ATHR_DISCONNECT_PUSH", null, "red", {
    notes: "Red throttle A/THR disconnect (event A32NX.FCU_ATHR_DISCONNECT_PUSH).",
  }),
];
// make disconnect buttons read red
for (const c of fcu) if (c.id.endsWith("_disc")) c.icon.legendColor = "#ff5a5a";

const knob = (id, label, legend, key, valueExpr, format, unit, managedExpr, dashesExpr, ev3, extraVars = {}) => ({
  id, panel: "Glareshield / FCU", label, input: "dial",
  vars: { v: L(`A32NX_FCU_AFS_DISPLAY_${key}_VALUE`), ...extraVars },
  icon: {
    kind: "fcu-knob", legend,
    value: { expr: valueExpr, format, unit, ...(managedExpr ? { managed: managedExpr } : {}), ...(dashesExpr ? { dashes: dashesExpr } : {}) },
  },
  inputs: {
    cw: [ev(`A32NX.FCU_${ev3}_INC`)], ccw: [ev(`A32NX.FCU_${ev3}_DEC`)],
    push: [ev(`A32NX.FCU_${ev3}_PUSH`)], pull: [ev(`A32NX.FCU_${ev3}_PULL`)],
  },
  confidence: "doc",
  notes: `Rotate: A32NX.FCU_${ev3}_INC/DEC. Single press = PUSH (managed), double press = PULL (selected). Display vars A32NX_FCU_AFS_DISPLAY_${key}_*.`,
});

fcu.push(
  knob("fcu.spd", "FCU SPD/MACH knob", ["SPD", "MACH"], "SPD_MACH", "mach ? v * 100 : v", "%03d", "", "m",
    "d", "SPD", {
      m: L("A32NX_FCU_AFS_DISPLAY_SPD_MACH_MANAGED"), d: L("A32NX_FCU_AFS_DISPLAY_SPD_MACH_DASHES"), mach: L("A32NX_FCU_AFS_DISPLAY_MACH_MODE"),
    }),
  knob("fcu.hdg", "FCU HDG/TRK knob", ["HDG", "TRK"], "HDG_TRK", "v", "%03d", "", "m", "d", "HDG", {
    m: L("A32NX_FCU_AFS_DISPLAY_HDG_TRK_MANAGED"), d: L("A32NX_FCU_AFS_DISPLAY_HDG_TRK_DASHES"),
  }),
  knob("fcu.alt", "FCU ALT knob", ["ALT"], "ALT", "v", "%05d", "ft", "m", null, "ALT", {
    m: L("A32NX_FCU_AFS_DISPLAY_LVL_CH_MANAGED"),
  }),
  knob("fcu.vs", "FCU V/S-FPA knob", ["V/S", "FPA"], "VS_FPA", "v", "%04d", "", null, "d", "VS", {
    d: L("A32NX_FCU_AFS_DISPLAY_VS_FPA_DASHES"),
  }),
);
// ALT knob has no mach/dash variables; fix up the vars of the first-pass shape
const alt = fcu.find((c) => c.id === "fcu.alt");
alt.notes += " Managed dot = LVL/CH managed. Increment (100/1000) via the ALT INCR button.";

// ---------------- EFIS -----------------
const efis = [];
for (const side of ["L", "R"]) {
  const panel = `Glareshield / EFIS ${side === "L" ? "CAPT" : "F/O"}`;
  const btn = (b, legend, color) => ({
    id: `efis.${side.toLowerCase()}.${b.toLowerCase()}`, panel, label: `EFIS ${side} ${b}`, input: "key",
    vars: { lit: L(`A32NX_FCU_EFIS_${side}_${b}_LIGHT_ON`) },
    icon: { kind: "fcu-button", legend, lights: [{ pos: "single", label: "", color, on: "lit" }] },
    inputs: { press: [ev(`A32NX.FCU_EFIS_${side}_${b}_PUSH`)] },
    confidence: "doc",
    notes: `Event A32NX.FCU_EFIS_${side}_${b}_PUSH, light A32NX_FCU_EFIS_${side}_${b}_LIGHT_ON.`,
  });
  efis.push(btn("FD", ["FD"], "green"), btn("LS", ["LS"], "green"));
  for (const b of ["CSTR", "WPT", "VORD", "NDB", "ARPT"]) efis.push(btn(b, [b], "green"));
  efis.push({
    id: `efis.${side.toLowerCase()}.chrono`, panel, label: `EFIS ${side} CHRONO`, input: "key", vars: {},
    icon: { kind: "fcu-button", legend: ["CHR"] },
    inputs: { press: [ev(`A32NX.EFIS_${side}_CHRONO_PUSHED`)] },
    confidence: "doc", notes: `Event A32NX.EFIS_${side}_CHRONO_PUSHED.`,
  });
  efis.push({
    id: `efis.${side.toLowerCase()}.baro`, panel, label: `EFIS ${side} BARO knob`, input: "dial",
    vars: {
      v: L(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE`),
      vm: L(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_VALUE_MODE`),
      bm: L(`A32NX_FCU_EFIS_${side}_DISPLAY_BARO_MODE`),
    },
    icon: {
      kind: "baro-knob", legend: ["BARO"],
      value: { expr: "vm == 2 ? v * 100 : v", format: "%04d", dashes: "bm == 0", dashText: "STD", unit: "vm == 2 ? 0 : 0" },
    },
    inputs: {
      cw: [ev(`A32NX.FCU_EFIS_${side}_BARO_INC`)], ccw: [ev(`A32NX.FCU_EFIS_${side}_BARO_DEC`)],
      push: [ev(`A32NX.FCU_EFIS_${side}_BARO_PUSH`)], pull: [ev(`A32NX.FCU_EFIS_${side}_BARO_PULL`)],
    },
    confidence: "doc",
    notes: "Single press = push (STD), double press = pull (QNH). Value shown x100 when inHg.",
  });
  // unit must be literal text
  const b = efis[efis.length - 1];
  b.icon.value.unit = "hPa / inHg";
}
writeFileSync(join(out, "fcu.json"), JSON.stringify(fcu, null, 2));
writeFileSync(join(out, "efis.json"), JSON.stringify(efis, null, 2));
console.log(`fcu.json: ${fcu.length} controls, efis.json: ${efis.length} controls`);
