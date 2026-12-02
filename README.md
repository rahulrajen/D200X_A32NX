# A32NX for Ulanzi D200X

Control the **FlyByWire A32NX** in **MSFS 2020** from an **Ulanzi D200X** with icons that mirror the real
cockpit state: pushbutton light bars glow when the sim says they are lit, FCU knobs show the live
SPD / HDG / ALT / V/S values with dashes and managed dots, switches show their true position.

* 312 controls: FCU, EFIS (both sides), glareshield, the whole overhead, ECAM control panel, pedestal, instrument panel. (No MCDU.)
* Knobs: rotate, **press = push**, **double-press = pull** (FCU SPD/HDG/ALT/V/S, EFIS baro).
* Keys are real momentary buttons: press-and-hold sends *press* on key-down and *release* on key-up.
* A web GUI to map, debug and fix everything (device view, layout editor, control editor, variable explorer, console, health checks).
* Works without the sim for development (`--mock`), so the whole chain can be tried anywhere.

> Status: **v0.1, not yet tested against a real sim or the physical device.** Everything is covered by
> unit tests and an end-to-end run against a simulated Studio and a mock sim, but the first runs on
> your sim PC will need the checks in [docs/TESTING.md](docs/TESTING.md). The GUI is built to make
> that quick: it tells you what is wrong and lets you fix names without touching code.

## How it works

```
 MSFS 2020 + A32NX
      │  SimConnect (variables, events, input events)
      ▼
 Bridge (Node/TypeScript)  ── web GUI  http://localhost:7878
      │  WebSocket ws://127.0.0.1:7878/plugin
      ▼
 Ulanzi Studio plugin (thin: forwards inputs, shows icons)
      ▼
 D200X
```

The bridge owns all logic (sim connection, icon rendering, push/pull/hold semantics, pages). Details in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start (on the PC that runs the sim and Ulanzi Studio)

Requirements: Windows 10/11, Node.js 20+, Ulanzi Studio, MSFS 2020 with the FlyByWire A32NX (development version).

```powershell
git clone <your-repo-url> a32nx-d200x
cd a32nx-d200x
npm install
npm run build
npm run install:plugin        # copies the plugin into Ulanzi Studio's plugin folder
start.bat                     # starts the bridge  (or: npm start)
```

Then:

1. Restart **Ulanzi Studio**. Under *FlyByWire A32NX* drag **A32NX Button** onto the keys and **A32NX Knob** onto the knobs. Leave each on *Auto*.
2. Start MSFS, load the A32NX. The bridge connects by itself and the keys fill with the FCU page.
3. Open **http://localhost:7878** for the GUI. Use the **Menu** key (middle of the bottom row) to jump between panels, or *Prev/Next* to page.

No sim at hand? `start.bat --mock` (or `npm run start:mock`) runs a fake A32NX that models the FCU, so keys and knobs react.

### Without the hardware

```powershell
npm run start:mock        # bridge with fake sim
npm run fake-studio       # fake Ulanzi Studio (ports 3906 / 3907)
# open plugin/com.ulanzi.a32nx.ulanziPlugin/plugin/app.html?port=3906&bridge=ws://127.0.0.1:7878/plugin in a browser
```

The GUI *Device* tab lets you press and turn everything with the mouse.

## Daily use

* **Pages**: the layout is generated automatically (a Menu page + one or more pages per panel). The last three keys are *Prev / Menu / Next*. Edit or replace it in the GUI (*Layout* tab).
* **Pin a key** to one control: in Studio select the action, choose a control in the *Control* dropdown (or use *Device → Assign* in the GUI).
* **Knobs**: single press = push (managed), double press = pull (selected). Timing is *Settings → double press*. The push is delayed by that window so a double press is not mistaken for a push.
* **Something not working?** Open the GUI **Dashboard**: the health check lists what is wrong and how to fix it. *Download diagnostics* produces one file with state, logs and variables to send back.

## Layout of the repo

| Path | What |
|---|---|
| `packages/shared` | Control schema, expression evaluator, SVG icon renderer, validation, wire protocol |
| `packages/bridge` | The bridge: SimConnect + mock sim adapters, engine, WebSocket/HTTP server |
| `packages/gui` | The web GUI (Preact, built into `packages/bridge/public`) |
| `plugin/com.ulanzi.a32nx.ulanziPlugin` | The Ulanzi Studio plugin |
| `catalog/controls/*.json` | All 312 control definitions (data, no code) |
| `docs/` | Architecture, testing guide, catalog guide, icon sheet |
| `scripts/` | Installer, fake Studio, catalog validator/generator, icon tools |

## Commands

| | |
|---|---|
| `npm run build` | build shared + GUI + bridge |
| `npm start` / `npm run start:mock` | run the bridge (real sim / fake sim) |
| `npm test` | unit + engine tests |
| `npm run validate:catalog` | check every control definition |
| `npm run icon-sheet` | render `docs/icon-sheet.html` with every icon in off/on state |
| `npm run install:plugin` | install the plugin into Ulanzi Studio (`-- --link` for development, `-- --target <dir>` to override) |

Bridge options: `--mock`, `--port 7878`, `--lan` (open the GUI from other PCs; `start.bat` uses it), `--host 127.0.0.1`, `--data <dir>`, `--simconnect-host <ip> --simconnect-port <port>`, `--debug`. The bridge has no authentication. With `--lan` anyone on your network can open the GUI and control the aircraft, so only use it on a trusted network (the Studio plugin connection itself is always restricted to the local PC). On startup the bridge prints the `http://<your-ip>:7878` address; Windows Firewall may ask to allow Node.js on private networks.

## Honest limitations

* Not every control can be driven by plain SimConnect. `B:` input events and `H:` events/calculator code are supported (the latter through the MobiFlight WASM module, experimental). Two-parameter `K:2:` events are not.
* Guarded switches (IDG disconnect, fire agents, RAT) fire without their guard.
* 16 controls are marked `guess` and 194 `source` (derived from FBW source, not yet confirmed in the sim); none is marked `tested` yet. The GUI shows the confidence per control; mark controls *tested* once you have verified them.

Not affiliated with FlyByWire Simulations, Microsoft or Ulanzi. MIT licensed.
