# A32NX-D200X

FlyByWire A32NX (MSFS 2020) controller plugin for the Ulanzi D200X. Read README.md and docs/ARCHITECTURE.md first.

* Monorepo (npm workspaces): `packages/shared` (schema, expr, icons, protocol), `packages/bridge` (engine, sim adapters, server), `packages/gui` (Preact, esbuild -> `packages/bridge/public`), `plugin/…ulanziPlugin` (plain JS, uses the vendored Ulanzi SDK libs), `catalog/controls/*.json` (data).
* Build `npm run build`; test `npm test`; catalog check `npm run validate:catalog`; run without the sim `npm run start:mock`.
* The sim, Studio and the D200X are **not available in the dev environment**. Verify with unit tests, `--mock`, `scripts/fake-studio.mjs` and the GUI; real-sim behaviour is confirmed by the maintainer via docs/TESTING.md and returned logs.
* Prefer editing catalog JSON over code for control fixes. Keep `confidence` honest (`doc` / `source` / `guess` / `tested`).
* The plugin protocol follows the Ulanzi SDK in `plugin/…/libs/js/ulanziApi.js`; unverified hardware assumptions are listed in docs/TESTING.md.
