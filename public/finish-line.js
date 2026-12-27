import { now, sync, timeOfDay, stayAwake } from './racetime.js';
const $ = (id) => document.getElementById(id);
let state = { rows: [], names: [], early: [], practice: false };
let queue = (() => { try { return JSON.parse(localStorage.getItem('taps')) ?? []; } catch { return []; } })();
let sending = false;

async function call(method, path, body) {
  const sent = Date.now();
  const res = await fetch('/api' + path, { method, signal: AbortSignal.timeout(8000), ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const out = await res.json();
  if (!res.ok) throw Object.assign(new Error(out.error), { status: res.status });
  if (out.now) sync(out.now, sent);
  return out;
}
const keep = () => { try { localStorage.setItem('taps', JSON.stringify(queue)); } catch { /* private browsing */ } };

// What the server has, plus anything still waiting to be sent.
function rows() {
  const list = state.rows.map((r) => ({ key: r.key, at: r.at }));
  for (const o of queue) {
    const i = list.findIndex((r) => r.key === o.key);
    if (o.op === 'del' && i >= 0) list.splice(i, 1);
    if (o.op === 'add' && i < 0) list.push({ key: o.key, at: o.at });
  }
  return list.sort((a, b) => a.at - b.at);
}
function push(op) { queue.push(op); keep(); draw(); send(); }
const add = (at) => push({ op: 'add', key: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''), at: Math.round(at) });

function signedOut() { $('login').hidden = false; $('panel').hidden = !queue.length; }
async function send() {
  if (sending) return;
  sending = true;
  try {
    do {
      const batch = queue.slice(0, 50);
      state = await call(batch.length ? 'POST' : 'GET', '/organiser/line', batch.length ? { ops: batch } : undefined);
      queue = queue.slice(batch.length);
      keep();
    } while (queue.length);
    $('login').hidden = true; $('panel').hidden = false;
    $('signal').textContent = 'Saved';
    $('msg').textContent = '';
  } catch (e) {
    $('signal').textContent = queue.length ? `${queue.length} waiting to send` : 'No signal';
    if (e.status === 401) { signedOut(); if (queue.length) $('msg').textContent = 'Sign in again to send your taps. They’re safe on this phone.'; }
    else if (e.status) $('msg').textContent = e.message;
  }
  sending = false;
  draw();
}

// A long list of cards, each with every name, is slow on a phone, so only the newest show until asked.
const NEWEST = 12;
let all = false;
let drawn = '';
function draw() {
  const list = rows();
  $('next').textContent = `Hand over card ${list.length + 1}`;
  $('undo').disabled = !list.length;
  $('practice').hidden = !state.practice;
  $('early').textContent = state.early.length ? `Scanned but not tapped yet: ${state.early.map((e) => `card ${e.card} ${e.name}`).join(', ')}` : '';
  $('all').hidden = list.length <= NEWEST;
  $('all').textContent = all ? 'Show the newest only' : `Show all ${list.length} cards`;
  const look = JSON.stringify([all, list, state.rows.map((r) => r.id), state.names]);
  if (look === drawn || $('taps').contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  drawn = look;
  const claimed = new Map(state.rows.map((r) => [r.card, r]));
  const from = all ? 0 : Math.max(0, list.length - NEWEST);
  $('taps').replaceChildren(...list.slice(from).map((r, at) => {
    const i = from + at;
    const card = i + 1;
    const li = document.createElement('li');
    const who = document.createElement('select');
    who.setAttribute('aria-label', `Name for card ${card}`);
    const c = claimed.get(card);
    who.append(new Option('No name yet', ''));
    if (c?.name) who.append(new Option(c.name, c.id, true, true));
    for (const n of state.names) who.append(new Option(n.name, n.id));
    who.onchange = async () => {
      const id = who.value === '' ? null : Number(who.value);
      who.blur();
      try { state = await call('POST', '/organiser/line/name', { card, id }); $('msg').textContent = ''; } catch (e) { $('msg').textContent = e.status ? e.message : 'No connection. The name wasn’t saved.'; }
      drawn = '';
      draw();
    };
    const missed = Object.assign(document.createElement('button'), { className: 'link', textContent: 'Missed one before' });
    missed.onclick = () => add(i ? Math.max(list[i - 1].at + 1, r.at - 1000) : r.at - 1000);
    const gone = Object.assign(document.createElement('button'), { className: 'link', textContent: 'Delete' });
    gone.onclick = () => { if (gone.dataset.sure) return push({ op: 'del', key: r.key }); gone.dataset.sure = '1'; gone.textContent = 'Sure?'; };
    li.append(Object.assign(document.createElement('b'), { textContent: card }), Object.assign(document.createElement('strong'), { textContent: timeOfDay(r.at) }), who, missed, gone);
    return li;
  }).reverse());
}

$('tap').addEventListener('pointerdown', (ev) => {
  if (ev.button) return;
  all = false;
  // When the finger landed, even if the phone was busy.
  const late = performance.now() - ev.timeStamp;
  add(now() - (late > 0 && late < 10_000 ? late : 0));
  navigator.vibrate?.(40);
});
$('tap').addEventListener('keydown', (ev) => { if (!ev.repeat && (ev.key === ' ' || ev.key === 'Enter')) { ev.preventDefault(); add(now()); } });
$('all').onclick = () => { all = !all; draw(); };
$('undo').onclick = () => { const last = rows().at(-1); if (last) push({ op: 'del', key: last.key }); };
$('clear').onclick = async () => {
  if (!$('clear').dataset.sure) { $('clear').dataset.sure = '1'; $('clear').textContent = 'Tap again to clear it'; return; }
  try { await send(); state = await call('POST', '/organiser/line/clear', {}); } catch (e) { $('msg').textContent = e.status ? e.message : 'No connection. Nothing was cleared.'; }
  delete $('clear').dataset.sure; $('clear').textContent = 'Clear the practice';
  draw();
};
$('login').onsubmit = async (ev) => {
  ev.preventDefault();
  try { await call('POST', '/login', { password: $('login').password.value }); $('login').reset(); $('msg').textContent = ''; await send(); } catch (e) { $('msg').textContent = e.status ? e.message : 'No connection. Try again.'; }
};
setInterval(() => { $('clock').textContent = timeOfDay(now()); }, 100);
setInterval(() => { if (!document.hidden && $('login').hidden) send(); }, 4000);
addEventListener('online', send);
stayAwake();
send();
