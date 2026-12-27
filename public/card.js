const $ = (id) => document.getElementById(id);
const card = decodeURIComponent(location.pathname.split('/')[2] ?? '');
const tokens = (() => { try { return JSON.parse(localStorage.getItem('mine')) ?? []; } catch { return []; } })();
let names = [];
let showAll = false;
let timer = 0;

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ card, tokens, ...body }) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
function drawNames() {
  const want = $('card-search').value.trim().toLowerCase();
  $('card-names').replaceChildren(...names.filter((n) => n.name.toLowerCase().includes(want)).map((n) => {
    const b = document.createElement('button');
    b.className = 'name';
    b.append(n.name, Object.assign(document.createElement('span'), { textContent: n.start === 'pretend' ? 'pretend runner' : `started ${n.start}` }));
    b.onclick = () => claim(n.id);
    return b;
  }));
}
function draw(s) {
  names = s.names;
  $('card-top').textContent = `Card ${s.card}`;
  $('card-place').textContent = nth(s.place);
  $('card-time').textContent = s.finish ? `Finished at ${s.finish}` : 'Your time will show up here in a moment';
  $('card-practice').hidden = !s.practice;
  const you = !s.name && !showAll && s.you;
  $('card-you').hidden = !you;
  if (you) { $('card-you-h').textContent = `Are you ${s.you.name}?`; $('card-yes').onclick = () => claim(s.you.id); }
  $('card-pick').hidden = !!(s.name || you);
  $('card-done').hidden = !s.name;
  if (s.name) $('card-done-h').textContent = `Nice run, ${s.name}`;
  drawNames();
  clearTimeout(timer);
  if (!s.finish) timer = setTimeout(load, 5000);
}
async function run(work) {
  try { draw(await work()); $('card-error').textContent = ''; } catch (e) {
    $('card-error').textContent = e instanceof TypeError ? 'No connection. Try again in a moment.' : e.message;
    if ($('card-place').textContent === '…') { $('card-place').textContent = '?'; $('card-time').textContent = ''; }
  }
}
const load = () => run(() => post('/api/card'));
const claim = (id) => run(() => post('/api/card/claim', { id }));
$('card-search').oninput = drawNames;
$('card-no').onclick = () => { showAll = true; load(); };
$('card-wrong').onclick = () => { showAll = true; claim(null); };
load();
