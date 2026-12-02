/**
 * Control catalog schema.
 *
 * A "control" is one physical thing in the A32NX cockpit (pushbutton, switch,
 * FCU knob, ...). Everything the bridge does is driven by these definitions:
 *   - which sim variables to read          (`vars`)
 *   - how the icon looks for a given state (`icon`)
 *   - what to send to the sim on input     (`inputs`)
 *
 * Catalog files live in /catalog/controls/*.json and are plain data, so adding or
 * fixing a control never requires a code change. The web GUI can edit them too.
 */

// ---------------------------------------------------------------------------
// Variables
// ---------------------------------------------------------------------------

/**
 * A sim variable. Name uses the MSFS prefix convention:
 *   "L:A32NX_OVHD_ELEC_BAT_1_PB_IS_AUTO"   local variable
 *   "A:AUTOPILOT MASTER,Bool"               simvar with unit after a comma
 */
export interface VarRef {
  /** Full variable name incl. prefix, e.g. `L:A32NX_FCU_AFS_DISPLAY_HDG_TRK_VALUE`. */
  name: string;
  /** Unit for A: vars. L: vars are always "number". */
  unit?: string;
}

/**
 * Variables of a control are referenced from expressions by alias.
 * `{ "fault": "L:A32NX_..._HAS_FAULT" }` -> expression `fault > 0`.
 */
export type VarMap = Record<string, string | VarRef>;

/** Expression source. See expr.ts for the grammar. Aliases are plain identifiers. */
export type Expr = string;

// ---------------------------------------------------------------------------
// Actions (what happens on input)
// ---------------------------------------------------------------------------

export type Action =
  /**
   * Fire a SimConnect (custom) event. Custom A32NX events are named like
   * `A32NX.FCU_HDG_PUSH`; standard sim events like `TOGGLE_NAV_LIGHTS` are also fine.
   * `param` may be a number or an Expr string evaluated against current vars.
   */
  | {
      type: "event";
      name: string;
      param?: number | Expr;
      /**
       * Extra parameters for events that take several values (like `K:2:` style events, e.g.
       * `STROBES_SET` with an index). Sent after `param` as data1..data4 (max 4).
       */
      params?: (number | Expr)[];
    }
  /** Write an L: variable. `value` may be a number or an Expr. */
  | { type: "lvar"; name: string; op: "set"; value: number | Expr }
  /** Toggle an L: variable between 0 and 1 based on its current value. */
  | { type: "lvar"; name: string; op: "toggle" }
  /**
   * Run raw RPN calculator code (needs the MobiFlight WASM module in the sim), e.g.
   * `(>H:A320_Neo_ATC_BTN_0)`. Used for H: events that plain SimConnect cannot trigger.
   */
  | { type: "calc"; code: string }
  /** Run several actions in order (optionally with a delay in ms between). */
  | { type: "sequence"; steps: Action[]; delayMs?: number }
  /** Bridge-internal: change virtual page. */
  | { type: "page"; op: "next" | "prev" | "goto"; page?: string }
  /** Only run `then` if the expression is truthy, else `else`. */
  | { type: "if"; cond: Expr; then: Action[]; else?: Action[] };

export interface Inputs {
  /** Key down / dial press (single). For keys this is the "hold" start. */
  press?: Action[];
  /** Key up / dial release. Together with `press` this gives true press-and-hold behaviour. */
  release?: Action[];
  /** Dial rotate clockwise / counter-clockwise. */
  cw?: Action[];
  ccw?: Action[];
  /** Dial rotate while pressed. */
  holdCw?: Action[];
  holdCcw?: Action[];
  /**
   * Knob push/pull semantics (FCU, baro):
   *  - single press  -> `push`
   *  - double press  -> `pull`
   * If a dial control defines neither, `press` is used for single press.
   */
  push?: Action[];
  pull?: Action[];
  /** Long press (>= longPressMs). Optional extra. */
  long?: Action[];
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

export type LightColor = "white" | "amber" | "green" | "blue" | "red" | "cyan" | "magenta";

/** A light bar / annunciator segment on a button. */
export interface LightDef {
  /** Where the light sits on the button face. */
  pos: "top" | "bottom" | "single";
  /** Text on the light (e.g. FAULT, ON, OFF, AVAIL, OPEN). */
  label: string;
  color: LightColor;
  /** Lit when expression is truthy. */
  on: Expr;
  /** Optional: flash when truthy. */
  flash?: Expr;
}

export type IconKind =
  /** Overhead style square pushbutton with up to two light bars (FAULT / ON etc.) */
  | "pb"
  /** Square pushbutton with a single big light/legend (glareshield style: AP1, LOC, APPR ...). */
  | "fcu-button"
  /** Master warning / master caution style big lit button. */
  | "master"
  /** Toggle/guarded switch with two or three positions. */
  | "switch"
  /** Rotary selector (knob with labelled positions). */
  | "selector"
  /** FCU rotary encoders: shows the LCD value, managed dot etc. */
  | "fcu-knob"
  /** EFIS baro knob + value. */
  | "baro-knob"
  /** Plain text/value tile (clock, status). */
  | "readout"
  /** Page navigation or special tile. */
  | "nav";

export interface IconSpec {
  kind: IconKind;
  /** Legend text lines, printed on the button (e.g. ["BAT", "1"]). */
  legend: string[];
  /** Annunciator lights. */
  lights?: LightDef[];
  /**
   * For switch / selector: position labels and the expression yielding the active index.
   * `positions[0]` is the first position.
   */
  positions?: string[];
  position?: Expr;
  /** For knob/readout kinds: value display. */
  value?: {
    expr: Expr;
    /** printf-ish format: "%03d", "%.2f", "%d" ... */
    format?: string;
    /** Show dashes when expression is truthy (FCU dashes). */
    dashes?: Expr;
    /** Text shown instead of the value while `dashes` is truthy (default: dashes, e.g. `STD`). */
    dashText?: string;
    /** Show a managed dot when truthy. */
    managed?: Expr;
    /** Small label above/below the value (e.g. "HDG", "ft"). */
    unit?: string;
    color?: LightColor;
  };
  /**
   * Switch/guard/button body state, for things like guarded switches and latched buttons:
   * truthy -> button considered "pressed in / latched" visually.
   */
  latched?: Expr;
  /** True when the control is considered unavailable (greys out). */
  disabled?: Expr;
  /** Free-form accent colour override for legend text. */
  legendColor?: string;
}

// ---------------------------------------------------------------------------
// Control
// ---------------------------------------------------------------------------

export type ControlInputKind = "key" | "dial" | "both";

export interface ControlDef {
  /** Unique, stable id, dot-separated: `ovhd.elec.bat1`, `fcu.hdg`, `glare.ap1`. */
  id: string;
  /** Panel for grouping in the GUI: `Glareshield / FCU`, `Overhead / ELEC`, ... */
  panel: string;
  /** Short human readable name shown in the GUI and in Studio. */
  label: string;
  /** What device input this control is designed for. */
  input: ControlInputKind;
  vars: VarMap;
  icon: IconSpec;
  inputs: Inputs;
  /**
   * Confidence of the variable/event names.
   *  - "doc":       taken from official FBW docs (flybywiresim/aircraft docs)
   *  - "source":    derived from FBW source code / model behaviours, not yet tested in the sim
   *  - "tested":    confirmed working in the sim (set by the maintainer after testing)
   *  - "guess":     best guess, needs checking in the sim with the GUI's variable explorer
   */
  confidence: "doc" | "source" | "tested" | "guess";
  /** Free-text notes, e.g. where the names came from or known quirks. */
  notes?: string;
  tags?: string[];
}

// ---------------------------------------------------------------------------
// Layout (device -> control assignment)
// ---------------------------------------------------------------------------

/**
 * A layout assigns controls to "slots". Slots are positions on the device. The
 * Studio plugin tells the bridge which slots exist (from the actions the user
 * dragged onto the device); the layout decides what each slot shows on which page.
 */
export interface Layout {
  version: 1;
  name: string;
  /** Page order. */
  pages: LayoutPage[];
  /** Page shown at startup. */
  startPage: string;
}

export interface LayoutPage {
  id: string;
  title: string;
  /**
   * slot ref -> control id. A slot ref is either an exact slot id (`k0_1`, `d2`) or an
   * ordinal over the discovered, sorted slots: `key:0`, `key:1`, ... / `dial:0`, `dial:1`.
   * Ordinals make layouts independent of how Studio numbers the keys.
   */
  slots: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Runtime state model shared by bridge / GUI
// ---------------------------------------------------------------------------

export type VarValue = number | null;

export interface VarSnapshot {
  [varName: string]: { value: VarValue; ts: number };
}

export interface SlotInfo {
  /** Slot id: `k<col>_<row>` or `d<index>`. */
  id: string;
  controller: "Keypad" | "Encoder";
  /** Studio context string (opaque) used to address the key when sending icons. */
  context: string;
  /** Last known pixel size the host wants (unknown => default). */
  active: boolean;
  /** Manual override from Studio's Property Inspector: fixed control id for this slot. */
  fixedControl?: string;
  /** Raw `key` field as Studio reported it (kept for troubleshooting key numbering). */
  rawKey?: string;
  /** Filled by the bridge: ordinal among slots of the same controller type (0-based). */
  ordinal?: number;
  /** Filled by the bridge: control currently shown on this slot. */
  controlId?: string | null;
}

export interface ResolvedSlot {
  slot: SlotInfo;
  controlId: string | null;
  pageId: string;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  ts: number;
  level: LogLevel;
  src: string;
  msg: string;
  data?: unknown;
}

export type SimStatus = "disconnected" | "connecting" | "connected" | "mock";
