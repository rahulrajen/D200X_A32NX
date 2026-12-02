# Architecture

```
 Ulanzi Studio ──ws:3906──► plugin main service (HTML, QtWebEngine)
                                   │ ws:7878/plugin
                                   ▼
 browser ──ws:7878/gui──►  bridge (Node)  ──SimConnect──► MSFS
                           ├ Engine (state, pages, input semantics, rendering)
                           ├ Catalog (JSON controls)  + user overrides in data/
                           └ SimAdapter: SimConnectAdapter | MockAdapter
```

## Why a separate bridge

* The plugin runs inside Studio's embedded browser; SimConnect needs a Node process.
* Everything testable lives in the bridge (mock sim, fake Studio, unit tests), so the plugin can stay
  ~300 lines that rarely change.
* The GUI talks to the bridge only, so it works without Studio.

## Control definitions

A control (`catalog/controls/*.json`, schema in `packages/shared/src/schema.ts`) declares:

* `vars`: alias → variable (`L:`, `A:name,unit`, `B:` input-event value).
* `icon`: kind (`pb`, `fcu-button`, `master`, `switch`, `selector`, `fcu-knob`, `baro-knob`, `readout`, `nav`), legend, lights (`on`/`flash` expressions), positions, value format.
* `inputs`: actions for `press` / `release` (momentary), `cw` / `ccw` (rotate), `push` / `pull` (single / double press), `long`.
* Actions: `event` (K:, A32NX.*, B:, H:), `lvar` set/toggle, `calc` (RPN via MobiFlight), `sequence`, `if`, `page`.

Expressions use a tiny safe evaluator (`packages/shared/src/expr.ts`, no `eval`).

## Slots, pages, layouts

* A **slot** is a key or dial the user placed in Studio (`k<col>_<row>` or `d<n>`).
* A **layout** maps slot refs (`key:0`, `dial:2`, or exact ids) to control ids per page. Ordinals make a layout independent of how Studio numbers keys.
* No saved layout → an automatic one is generated (menu + panel pages, last three keys = Prev/Menu/Next). Saved layouts live in `data/layout.json`.
* A key can also be *pinned* to one control in Studio's property inspector (overrides the page).

## Input semantics (engine.ts)

* Control has `push`/`pull`: single press → `push` after the double-press window, double press → `pull`.
* Otherwise `press` fires on key-down, `release` on key-up (true hold).
* `long` fires after `longPressMs` and cancels the click.

## Data flow for an icon

sim var change → engine marks dependent slots dirty → render SVG (shared) → send to plugin → plugin rasterises to PNG on a canvas → `setBaseDataIcon`. Unchanged SVGs are never re-sent.

## Extending

* New control: edit JSON (or the GUI), no code. Run `npm run validate:catalog`.
* New simulator backend: implement `SimAdapter` (`packages/bridge/src/sim/types.ts`).
* New icon kind: `packages/shared/src/icons.ts`, then add to `IconKind` and the validator.
