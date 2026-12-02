# Adding or fixing a control

Easiest: GUI → **Controls** → pick a control (or *New*), edit, *Save*. Saved changes go to
`data/controls/user.json` and override the shipped definition with the same `id`; *Delete override*
restores the default. The same JSON can be edited by hand in `catalog/controls/*.json` for changes you
want to commit.

## Minimal examples

Momentary-style overhead pushbutton with FAULT and ON lights, toggled through its state variable:

```json
{
  "id": "ovhd.hyd.ptu",
  "panel": "Overhead / HYD",
  "label": "PTU",
  "input": "key",
  "vars": { "auto": "L:A32NX_OVHD_HYD_PTU_PB_IS_AUTO", "fault": "L:A32NX_OVHD_HYD_PTU_PB_HAS_FAULT" },
  "icon": {
    "kind": "pb",
    "legend": ["PTU"],
    "lights": [
      { "pos": "top", "label": "FAULT", "color": "amber", "on": "fault" },
      { "pos": "bottom", "label": "OFF", "color": "white", "on": "!auto" }
    ]
  },
  "inputs": { "press": [{ "type": "lvar", "name": "L:A32NX_OVHD_HYD_PTU_PB_IS_AUTO", "op": "toggle" }] },
  "confidence": "source"
}
```

FCU-style knob (rotate, push, pull):

```json
"inputs": {
  "cw":  [{ "type": "event", "name": "A32NX.FCU_HDG_INC" }],
  "ccw": [{ "type": "event", "name": "A32NX.FCU_HDG_DEC" }],
  "push": [{ "type": "event", "name": "A32NX.FCU_HDG_PUSH" }],
  "pull": [{ "type": "event", "name": "A32NX.FCU_HDG_PULL" }]
}
```

Real press-and-hold button: `press` sets 1, `release` sets 0 (or fires the `…_Push` / `…_Release` input events).

## Where names come from

* FBW docs: `a320-simvars.md`, `a320-events.md`, `a32nx-input-events.md` in the `flybywiresim/aircraft` repository (`fbw-a32nx/docs`).
* Model behaviours: `fbw-a32nx/src/base/flybywire-aircraft-a320-neo/SimObjects/AirPlanes/FlyByWire_A320_NEO/model/`.
* In the sim, the GUI **Variables** tab shows live values for any name you type; the bridge diagnostics list the sim's real input-event names.

## Confidence

`doc` (in FBW docs) → `source` (found in FBW source) → `guess` → `tested` (you verified it in the sim). `npm run validate:catalog` checks syntax, unique ids and expression aliases. `node scripts/gen-fcu-catalog.mjs` regenerates `fcu.json` and `efis.json`.
