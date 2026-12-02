let current = 'auto';
let controls = [];
const sel = () => document.getElementById('control');

$UD.connect();

$UD.onConnected(() => {
  document.querySelector('.uspi-wrapper').classList.remove('hidden');
  $UD.sendToPlugin({ cmd: 'getControls' });
  setTimeout(() => $UD.sendToPlugin({ cmd: 'getControls' }), 1200);
  sel().addEventListener('change', () => {
    current = sel().value;
    $UD.sendParamFromPlugin({ control: current });
  });
});

function fromParam(param) {
  if (param && typeof param.control === 'string' && param.control) current = param.control;
  render();
}

$UD.onAdd((jsn) => fromParam(jsn && jsn.param));
$UD.onParamFromApp((jsn) => fromParam(jsn && jsn.param));

$UD.onSendToPropertyInspector((jsn) => {
  const p = jsn.payload || {};
  if (p.controls) controls = p.controls;
  if (p.fixed) current = p.fixed;
  document.getElementById('slot').textContent = p.slotId || '-';
  document.getElementById('bridge').textContent = p.bridge ? 'connected (' + p.bridgeUrl + ')' : 'NOT connected - start the bridge';
  render();
});

function render() {
  const s = sel();
  if (!s) return;
  const groups = {};
  controls.forEach((c) => {
    (groups[c.panel] = groups[c.panel] || []).push(c);
  });
  s.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = 'auto';
  auto.textContent = 'Auto (follow page layout)';
  s.appendChild(auto);
  Object.keys(groups).sort().forEach((panel) => {
    const og = document.createElement('optgroup');
    og.label = panel;
    groups[panel].forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.label;
      og.appendChild(o);
    });
    s.appendChild(og);
  });
  s.value = controls.some((c) => c.id === current) ? current : 'auto';
}
