/**
 * A32NX Ulanzi Studio plugin - main service.
 *
 * This is deliberately thin. All logic (sim connection, icon rendering, button semantics)
 * lives in the bridge. The plugin only:
 *   1. tells the bridge which keys/knobs the user placed on the device (slots),
 *   2. forwards key / dial events to the bridge,
 *   3. receives SVG icons from the bridge, rasterises them to PNG and sets them on the device.
 *
 * Bridge address can be changed through Studio global settings: { "bridgeUrl": "ws://host:7878/plugin" }.
 */
const PLUGIN_UUID = 'com.ulanzi.ulanzistudio.a32nx';
const PLUGIN_VERSION = '0.1.0';
const DEFAULT_BRIDGE = 'ws://127.0.0.1:7878/plugin';
const ICON_PX = 196;

/** context -> slot */
const slots = {};
// `?bridge=ws://host:port/plugin` overrides the bridge address (debugging aid)
let bridgeUrl = new URLSearchParams(location.search).get('bridge') || DEFAULT_BRIDGE;
let bridge = null;
let bridgeOpen = false;
let retryMs = 1000;
let retryTimer = null;
let controls = [];
let loggedRunOnly = false;

// ---------------------------------------------------------------- logging
function log(level, msg, data) {
  const line = '[a32nx] ' + msg;
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line, data !== undefined ? data : '');
  sendBridge({ type: 'log', level, msg, data });
}

// ---------------------------------------------------------------- bridge connection
function sendBridge(msg) {
  if (bridge && bridgeOpen) {
    try {
      bridge.send(JSON.stringify(msg));
      return true;
    } catch (e) {
      /* ignore */
    }
  }
  return false;
}

function connectBridge() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (bridge) { try { bridge.onclose = null; bridge.close(); } catch (e) { /* ignore */ } }
  try {
    bridge = new WebSocket(bridgeUrl);
  } catch (e) {
    scheduleRetry();
    return;
  }
  bridge.onopen = () => {
    bridgeOpen = true;
    retryMs = 1000;
    console.log('[a32nx] bridge connected', bridgeUrl);
    sendBridge({ type: 'hello', version: PLUGIN_VERSION });
    Object.values(slots).forEach(sendSlot);
  };
  bridge.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    onBridgeMessage(msg);
  };
  bridge.onclose = () => {
    const was = bridgeOpen;
    bridgeOpen = false;
    if (was) console.warn('[a32nx] bridge disconnected');
    scheduleRetry();
  };
  bridge.onerror = () => { /* onclose follows */ };
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; connectBridge(); }, retryMs);
  retryMs = Math.min(retryMs * 1.6, 8000);
}

function onBridgeMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      controls = msg.controls || [];
      break;
    case 'icon':
      queueIcon(msg.context, msg.svg);
      break;
    case 'settings':
      if (slots[msg.context]) {
        $UD.setSettings(msg.settings, msg.context);
        applySettings(slots[msg.context], msg.settings);
        sendSlot(slots[msg.context]);
      }
      break;
    case 'toast':
      $UD.toast(msg.msg);
      break;
    case 'alert':
      $UD.showAlert(msg.context);
      break;
  }
}

// ---------------------------------------------------------------- slots
function applySettings(slot, param) {
  const c = param && typeof param.control === 'string' ? param.control : '';
  slot.fixedControl = c && c !== 'auto' ? c : undefined;
  slot.settings = param || {};
}

function controllerOf(jsn) {
  if (jsn.controller === 'Encoder' || jsn.controller === 'Keypad') return jsn.controller;
  return String(jsn.uuid || '').endsWith('.knob') ? 'Encoder' : 'Keypad';
}

function sendSlot(slot) {
  sendBridge({
    type: 'slot',
    slot: {
      id: slot.id,
      controller: slot.controller,
      context: slot.context,
      active: slot.active !== false,
      fixedControl: slot.fixedControl,
      rawKey: String(slot.key),
    },
  });
}

function ensureSlot(jsn) {
  let s = slots[jsn.context];
  if (!s) {
    const controller = controllerOf(jsn);
    s = slots[jsn.context] = {
      context: jsn.context,
      key: jsn.key,
      controller,
      id: (controller === 'Encoder' ? 'd' : 'k') + jsn.key,
      active: true,
      lastKeyDown: 0,
    };
  }
  return s;
}

// ---------------------------------------------------------------- Studio events
$UD.connect(PLUGIN_UUID);

$UD.onConnected(() => {
  console.log('[a32nx] connected to Ulanzi Studio');
  $UD.getGlobalSettings();
  connectBridge();
});

$UD.onDidReceiveGlobalSettings((jsn) => {
  const url = jsn && jsn.settings && jsn.settings.bridgeUrl;
  if (url && url !== bridgeUrl) {
    bridgeUrl = url;
    connectBridge();
  }
});

$UD.onClose(() => console.warn('[a32nx] Studio socket closed'));

$UD.onAdd((jsn) => {
  delete lastSvg[jsn.context]; // Studio may have reset the key image: force a re-send
  const s = ensureSlot(jsn);
  applySettings(s, jsn.param);
  sendSlot(s);
});

$UD.onParamFromApp((jsn) => {
  const s = ensureSlot(jsn);
  applySettings(s, jsn.param);
  sendSlot(s);
});

$UD.onParamFromPlugin((jsn) => {
  const s = ensureSlot(jsn);
  applySettings(s, jsn.param);
  sendSlot(s);
});

$UD.onSetActive((jsn) => {
  const s = slots[jsn.context];
  if (!s) return;
  s.active = !!jsn.active;
  if (s.active) delete lastSvg[jsn.context]; // page/profile switched back: redraw
  sendSlot(s);
});

$UD.onClear((jsn) => {
  (jsn.param || []).forEach((p) => {
    const ctx = p.context;
    if (slots[ctx]) {
      delete slots[ctx];
      delete lastSvg[ctx];
      sendBridge({ type: 'slot-removed', context: ctx });
    }
  });
});

function input(jsn, input) {
  ensureSlot(jsn);
  sendBridge({ type: 'input', context: jsn.context, input });
}

$UD.onKeyDown((jsn) => {
  const s = ensureSlot(jsn);
  s.lastKeyDown = Date.now();
  input(jsn, { kind: 'keydown' });
});
$UD.onKeyUp((jsn) => input(jsn, { kind: 'keyup' }));
$UD.onDialDown((jsn) => input(jsn, { kind: 'dialdown' }));
$UD.onDialUp((jsn) => input(jsn, { kind: 'dialup' }));
$UD.onDialRotate((jsn) => {
  const ev = String(jsn.rotateEvent || '');
  const held = ev.startsWith('hold');
  const dir = ev.endsWith('left') ? 'left' : 'right';
  input(jsn, { kind: 'rotate', dir, held });
});

// Fallback: some Studio versions only send "run" (a plain tap). If no keydown preceded it,
// synthesise a quick press so buttons still work (press-and-hold is then unavailable).
$UD.onRun((jsn) => {
  const s = ensureSlot(jsn);
  if (Date.now() - s.lastKeyDown < 400) return; // keydown already handled it
  if (s.controller === 'Encoder') return;
  if (!loggedRunOnly) {
    loggedRunOnly = true;
    log('warn', "Studio sent 'run' without 'keydown': press-and-hold is not available on this Studio version");
  }
  input(jsn, { kind: 'keydown' });
  setTimeout(() => input(jsn, { kind: 'keyup' }), 90);
});

// Property inspector asks for the control list
$UD.onSendToPlugin((jsn) => {
  const p = jsn.payload || {};
  if (p.cmd === 'getControls') {
    const s = ensureSlot(jsn);
    $UD.sendToPropertyInspector(
      { controls, slotId: s.id, bridge: bridgeOpen, bridgeUrl, fixed: s.fixedControl || '' },
      jsn.context,
    );
  }
});

// ---------------------------------------------------------------- icons: SVG -> PNG
const lastSvg = {};
const pending = {};
let pumping = false;
const canvas = document.createElement('canvas');
canvas.width = canvas.height = ICON_PX;
const g = canvas.getContext('2d');

function queueIcon(context, svg) {
  if (lastSvg[context] === svg) return;
  pending[context] = svg;
  if (!pumping) pump();
}

function rasterise(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      g.clearRect(0, 0, ICON_PX, ICON_PX);
      g.drawImage(img, 0, 0, ICON_PX, ICON_PX);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('SVG decode failed'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

async function pump() {
  pumping = true;
  try {
    for (;;) {
      const ctxs = Object.keys(pending);
      if (!ctxs.length) break;
      const ctx = ctxs[0];
      const svg = pending[ctx];
      delete pending[ctx];
      if (!slots[ctx]) continue;
      try {
        const png = await rasterise(svg);
        lastSvg[ctx] = svg;
        $UD.setBaseDataIcon(ctx, png);
      } catch (e) {
        log('error', 'Icon rasterise failed: ' + e.message);
      }
    }
  } finally {
    pumping = false;
  }
}

// Heartbeat so a half-open bridge socket is noticed.
setInterval(() => { if (bridgeOpen) sendBridge({ type: 'log', level: 'debug', msg: 'ping' }); }, 20000);
