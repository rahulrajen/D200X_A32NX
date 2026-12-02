import { getState, notify } from "./store";
import { send } from "./ws";

/** Un-pin slots (assign-slot with no control = follow the page layout again). */
export function unpinSlots(ids: string[]) {
  for (const id of ids) send({ type: "assign-slot", slot: id, controlId: null });
}

/** Explicitly confirmed, plain-language wrappers around actions that change what the bridge does. */
export function switchSim(mode: "mock" | "simconnect") {
  const msg =
    mode === "mock"
      ? "Switch to the MOCK simulator?\n\nThe connection to the real MSFS is dropped. Keys and knobs will then act on a FAKE aircraft and nothing reaches the sim until you switch back (or restart the bridge)."
      : "Switch to the real simulator (SimConnect)?\n\nThe fake aircraft is dropped and the bridge connects to MSFS (it keeps retrying until the sim is running).";
  if (confirm(msg)) send({ type: "set-sim", mode });
}

export function watchAll() {
  if (
    confirm(
      "Watch ALL catalog variables?\n\nThis subscribes to every variable of every control (several hundred). It is heavier on SimConnect and the log can fill with errors for names that do not exist. It lasts until the bridge restarts. Use it only for hunting wrong variable names.",
    )
  )
    send({ type: "watch-all" });
}

/** Panic button: auto layout, no pins, start page. Optionally also back to the real simulator. */
export function panicRestore(alsoRealSim: boolean) {
  const st = getState();
  const slots = st.bridge?.slots ?? [];
  const pinned = slots.filter((x) => x.fixedControl).map((x) => x.id);
  const msg =
    "Restore defaults?\n\n" +
    "1. Delete the saved custom layout (back to the automatic one)\n" +
    `2. Un-pin ${pinned.length} pinned slot(s) so every key follows the page\n` +
    "3. Go to the start page" +
    (alsoRealSim ? "\n4. Switch the bridge to the real simulator" : "") +
    "\n\nYour edited controls and settings are kept.";
  if (!confirm(msg)) return;
  send({ type: "reset-layout" });
  unpinSlots(pinned);
  if (alsoRealSim && st.bridge?.mockMode) send({ type: "set-sim", mode: "simconnect" });
  setTimeout(() => {
    const l = getState().layout;
    const page = l?.pages.find((p) => p.id === "glareshield-fcu-1")?.id ?? l?.startPage ?? l?.pages[0]?.id;
    if (page) send({ type: "set-page", page });
    notify("Defaults restored.", "info");
  }, 500);
}
