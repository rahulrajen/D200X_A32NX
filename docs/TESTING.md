# Testing on the sim PC

The development machine had no simulator, no Ulanzi Studio and no D200X. Everything below is what could
**not** be verified there. Work through it top to bottom; each step says what to look at and where to
fix it. Send back the *diagnostics* file (GUI → Dashboard → Download diagnostics) plus
`data/logs/bridge.log` after any step that fails.

## 0. Setup

```powershell
npm install; npm run build; npm run install:plugin; start.bat
```

Open http://localhost:7878.

## 1. Plugin ↔ Studio (no sim needed)

Start the bridge with `start.bat --mock`. Restart Ulanzi Studio, drag *A32NX Button* / *A32NX Knob* onto the device.

| Check | Expected | If not |
|---|---|---|
| GUI Dashboard: Plugin tile | *connected* | Bridge not running, port 7878 busy, or the plugin was not loaded (wrong plugin folder: pass `--target` to `install:plugin`). |
| GUI Device tab shows your keys/knobs | one cell per action you placed | Check `data/logs/bridge.log` for `Slot added` lines. |
| Dashboard → *Studio key ids* | e.g. `0_0`, `1_0` … | **Key numbering assumption**: the layout orders keys by `col_row` row-major. If the page fills in the wrong order, change *Settings → key order* to col-major. If ids look different (e.g. one number), tell me. |
| Icons appear on the keys | AP1 / AP2 / … FCU page | If the keys stay blank, check the plugin console (Studio → plugin debug) and the bridge log for `Icon rasterise failed`. |
| Knob icons | HDG value etc. on the knob displays | **Unverified**: icons on D200X knob displays are set with the same call as keys. If knobs stay blank/oddly cropped, we will switch to the `setFeedback` layout API. |
| Press-and-hold | bridge log shows `keydown` then `keyup` | If you only see taps and a warning *Studio sent 'run' without keydown*, hold semantics are unavailable on your Studio version. |
| Knob rotate / press / double-press | log shows `rotate`, then `A32NX.FCU_HDG_PUSH` (after the double-press window) or `..._PULL` for a double press | Adjust *Settings → double press* if your press speed needs longer. |

## 2. Sim connection

Start MSFS, load the A32NX in the cockpit, run `start.bat` (no `--mock`).

| Check | Expected | If not |
|---|---|---|
| Dashboard Sim tile | *connected* (MSFS) | Sim not running yet (bridge retries every 3 s); firewall; for a sim on another PC use `--simconnect-host <ip> --simconnect-port <port>` and enable SimConnect network access. |
| FCU keys light up (AP1 etc.) when you press AP1 in the cockpit | light follows | **Variable names**: Dashboard health check lists *variables never received*. The *Variables* tab shows the same list; edit the control (Controls tab) with the right name. |
| HDG knob display equals the FCU | live values | Same as above, plus compare `L:A32NX_FCU_AFS_DISPLAY_*` in the Variables tab. |
| Turning the knob changes the FCU | HDG changes | Console → *Sent to sim* shows result; red = error text. If events are accepted but nothing happens, the event name or the aircraft version differs. |
| Push / pull | managed dot / selected | `A32NX.FCU_*_PUSH/PULL`. |

Plain-SimConnect assumptions worth watching in the logs (`data/logs/bridge.log`, search `simconnect`):
* L: variables **read** through ordinary data definitions (`L:` prefix) and **written** with SetDataOnSimObject. If writes of L-vars have no effect on overhead buttons, the control's input must use an event instead; the GUI's control editor lets you change it.
* An unknown `L:` variable usually does **not** raise an error: MSFS silently returns 0. So "never received" is only reliable for `B:` vars; for `L:` vars compare the value in the GUI *Variables* tab with the cockpit. A `SimConnect exception ... while: define ...` points to a malformed name.
* `Input event '...' not found` means a `B:` event name is unknown; the message lists similar names. `diagnostics → simulator.inputEventsSample` lists the real ones.

## 3. Overhead / pedestal

132 controls are `source` (taken from FBW's repo, unconfirmed) and 14 are `guess`. For each panel: press, watch the cockpit, and in the GUI Controls tab press *Mark as tested* (or fix and then mark). Known gaps are listed in each control's *notes*.

## 4. What to send back

1. `a32nx-d200x-diagnostics.json` (Dashboard → Download diagnostics)
2. `data/logs/bridge.log`
3. A line per failing control: what you pressed, what happened in the cockpit.

## Opening the GUI from another PC

`start.bat` starts the bridge in LAN mode and prints the address, e.g. `http://192.168.1.20:7878`. Open it from any browser on the same network. If it does not load, allow Node.js through Windows Firewall (private network) or run `npm start -- --lan` and check the printed address.

## If keys show the wrong icon or stop responding

1. GUI → Dashboard → **Panic: restore defaults** (resets the layout to auto, un-pins every key, goes to the FCU page).
2. Still wrong: close the bridge, delete `data/layout.json` (a saved custom layout from earlier GUI experiments), start it again.
3. Send the diagnostics file and `data/logs/bridge.log`.

## Knob display

**A32NX Knob** uses a custom layout (`layout-xl.json`): a big, framed, caption-free display with edge-to-edge numerals. It is the only knob action. If you placed the earlier `A32NX Knob` (built-in layout, with the "A32NX K" caption) or the experimental XL action, delete those and drag **A32NX Knob** onto the knobs again (re-pick the Control if you had pinned one).

## MobiFlight WASM module (ISIS, RMP, ATC keypad, clock reset/set)

44 controls trigger `H:` events, which plain SimConnect cannot do; they go through the MobiFlight WASM module. On the test sim the bridge tried every message size down to 64 bytes and every write to the `MobiFlight.Command` area returned `OUT_OF_BOUNDS`, which means that area does not exist: the module is not installed (or not loaded).

To enable these controls:
1. Install MobiFlight (https://www.mobiflight.com), then in MobiFlight Connector: *Settings -> MobiFlight Modules -> Install WASM module* (or copy the `mobiflight-event-module` package into the MSFS **Community** folder).
2. Restart MSFS and the bridge. The bridge log shows `MobiFlight WASM channel ready (...)` when it works; GUI -> Dashboard -> diagnostics `simulator.details.mobiflight` shows the state.
3. Re-run `node scripts/sim-verify.mjs --url ws://HOST:7878/gui --tier all --only "^(ip\.isis|rmp\.|ped\.atc\.key|ip\.clock)"` (aircraft on the ground).
