/* global qrcode */
const $ = (id) => document.getElementById(id);
let codes = [];

async function load() {
  const res = await fetch('/api/organiser/cards');
  $('login').hidden = res.ok;
  $('pick').hidden = !res.ok;
  if (!res.ok) { if (res.status !== 401) $('msg').textContent = 'The cards didn’t load. Refresh to try again.'; return; }
  ({ codes } = await res.json());
  draw();
}
function square(text) {
  const qr = qrcode(0, 'Q');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
  svg.firstChild.setAttribute('d', d);
  return svg;
}
const el = (tag, props) => Object.assign(document.createElement(tag), props);
function draw() {
  const from = $('pick').from.valueAsNumber;
  const to = $('pick').to.valueAsNumber;
  const chosen = from >= 1 && to >= from ? codes.slice(from - 1, to) : [];
  $('pages').textContent = chosen.length ? `${chosen.length} cards on ${Math.ceil(chosen.length / 8)} A4 pages.` : 'Pick a first and last card between 1 and 300.';
  const sheets = [];
  for (let i = 0; i < chosen.length; i += 8) {
    const sheet = el('div', { className: 'sheet' });
    for (const code of chosen.slice(i, i + 8)) {
      const card = el('div', { className: 'finish-card' });
      card.append(el('b', { textContent: code.split('-')[0] }), el('img', { src: '/runners-logo.png', alt: '' }), square(`${location.origin}/c/${code}`),
        el('p', { className: 'say', textContent: 'Scan me, then tap your name' }), el('p', { textContent: `No camera? ${location.host}/c/${code}` }));
      sheet.append(card);
    }
    sheets.push(sheet);
  }
  $('sheets').replaceChildren(...sheets);
  return chosen.length;
}
$('pick').oninput = draw;
$('pick').onsubmit = (ev) => { ev.preventDefault(); if (draw()) print(); };
$('login').onsubmit = async (ev) => {
  ev.preventDefault();
  $('msg').textContent = '';
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('login').password.value }) });
    if (!res.ok) throw Object.assign(new Error((await res.json()).error), { said: true });
    $('login').reset();
    await load();
  } catch (e) { $('msg').textContent = e.said ? e.message : 'No connection. Try again.'; }
};
load().catch(() => { $('msg').textContent = 'No connection. Refresh to try again.'; });
