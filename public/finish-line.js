import { now, sync, timeOfDay, stayAwake, offsetNow, startFrom } from './racetime.js';
import { CLOSES_AT, TROT_OVER } from './handicap.js';
import { ask, recall, remember, randomHex } from './net.js';
const $ = (id) => document.getElementById(id);

// The last answer is kept on this phone, so a reload with no signal or no sign-in still knows the count and the time.
const last = recall('line', null);
let state = last?.state ?? { rows: [], names: [], early: [] };
let ready = !!last;
const phone = recall('phone', null) ?? randomHex(16);
remember('phone', phone);
startFrom(last?.offset);

// Each unsent tap has its own spot, so a second tab can't wipe the first one's.
const stored = (o) => `tap:${o.key}:${o.op}`;
let queue = (() => {
  try { return Object.keys(localStorage).filter((k) => k.startsWith('tap:')).map((k) => recall(k, null)).filter(Boolean); } catch { return []; }
})().sort((a, b) => (a.op !== 'add') - (b.op !== 'add') || a.at - b.at);

async function call(method, path, body) {
  const sent = Date.now();
  const out = await ask(method, '/api' + path, body, 8000);
  if (out.now) sync(out.now, sent);
  return out;
}
// One question at a time, so an old answer can never land on top of a newer one.
let turn = Promise.resolve();
const inTurn = (work) => (turn = turn.then(work, work));

// What the server has, plus anything still waiting to be sent. Practice taps drop out once the real thing starts.
function rows() {
  const list = state.rows.map((r) => ({ ...r }));
  for (const o of queue) {
    const i = list.findIndex((r) => r.key === o.key);
    if (o.op === 'del' && i >= 0) list.splice(i, 1);
    if (o.op === 'blank' && i >= 0) list[i].blank = true;
    if (o.op === 'add' && i < 0) list.push({ key: o.key, at: o.at });
  }
  const race = now() >= CLOSES_AT;
  return list.filter((r) => r.at >= CLOSES_AT === race).sort((a, b) => a.at - b.at);
}
function push(op) { queue.push(op); remember(stored(op), op); asking = null; draw(); send(); }
const add = (at) => push({ op: 'add', key: randomHex(12), at: Math.round(at) });
function took(next) { state = { second: state.second, ...next }; ready = true; remember('line', { state, offset: offsetNow() }); }

function show(signedIn) {
  // Once it's up the button never goes away or moves: anyone can keep tapping while someone signs in below it.
  if (ready && $('panel').hidden) { $('panel').hidden = false; $('under').append($('msg'), $('login')); }
  $('login').hidden = signedIn;
}
let sending = false;
async function send() {
  if (sending) return;
  sending = true;
  await inTurn(async () => {
    try {
      do {
        const batch = queue.slice(0, 50);
        took(await call(batch.length ? 'POST' : 'GET', `/organiser/line?phone=${phone}`, batch.length ? { ops: batch } : undefined));
        queue = queue.slice(batch.length);
        for (const o of batch) try { localStorage.removeItem(stored(o)); } catch { /* private browsing */ }
      } while (queue.length);
      show(true);
      $('signal').textContent = 'Saved';
      if ($('msg').dataset.from === 'send') $('msg').textContent = '';
    } catch (e) {
      $('signal').textContent = queue.length ? `${queue.length} waiting to send` : e.status === 401 ? 'Signed out' : 'No signal';
      if (e.status === 401) { show(false); if (ready) say('Sign in again when you can. Keep tapping: nothing is lost, and it all sends once you’re in.', 'send'); }
      else { if (ready) show($('login').hidden); if (e.status) say(e.message, 'send'); else if (!ready) say('No signal, and this phone hasn’t signed in yet. It keeps trying.', 'send'); }
    }
  });
  sending = false;
  draw();
}
function say(text, from = '') { $('msg').textContent = text; $('msg').dataset.from = from; }

// A long list of cards, each with every name, is slow on a phone, so only the newest show until asked.
const NEWEST = 12;
let all = false;
let drawn = '';
let asking = null; // the row we're asking about: { key, about: 'gone' or 'missed' }
function draw() {
  const list = rows();
  $('next').textContent = `Hand over card ${list.length + 1}`;
  $('undo').disabled = !list.length;
  $('practice').hidden = now() >= CLOSES_AT;
  $('second').hidden = !state.second;
  $('over').hidden = now() < TROT_OVER;
  $('tap').disabled = now() >= TROT_OVER;
  $('early').textContent = state.early.length ? `Scanned but not tapped yet: ${state.early.map((e) => `card ${e.card} ${e.name}`).join(', ')}` : '';
  $('all').hidden = list.length <= NEWEST;
  $('all').textContent = all ? 'Show the newest only' : `Show all ${list.length} cards`;
  const look = JSON.stringify([all, list, asking, state.names]);
  if (look === drawn || $('taps').contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  drawn = look;
  const from = all ? 0 : Math.max(0, list.length - NEWEST);
  $('taps').replaceChildren(...list.slice(from).map((r, at) => {
    const i = from + at;
    const card = i + 1;
    const li = document.createElement('li');
    const who = document.createElement('select');
    who.setAttribute('aria-label', `Name for card ${card}`);
    const later = i < list.length - 1;
    who.append(new Option('No name yet', ''));
    if (r.name) who.append(new Option(r.name, r.id, true, true));
    for (const n of state.names) who.append(new Option(n.name, n.id));
    who.onchange = async () => {
      const id = who.value === '' ? null : Number(who.value);
      who.blur();
      await inTurn(async () => {
        // The number has to mean the same person to the server, so any waiting taps go first.
        try {
          if (queue.length) throw Object.assign(new Error(), { lost: true });
          took(await call('POST', '/organiser/line/name', { card, id })); say('');
        } catch (e) { say(e.status ? e.message : 'No connection. The name wasn’t saved, so pick it again in a moment.'); if (e.status === 401) show(false); }
      });
      drawn = '';
      draw();
    };
    const button = (textContent, onclick) => Object.assign(document.createElement('button'), { className: 'link', textContent, onclick });
    li.append(Object.assign(document.createElement('b'), { textContent: card }), Object.assign(document.createElement('strong'), { textContent: r.blank ? 'Not used' : timeOfDay(r.at) }), who);
    who.hidden = !!r.blank;
    const question = asking?.key === r.key && asking.about;
    const ask = (about) => { asking = about && { key: r.key, about }; draw(); };
    if (!question) { li.append(button('Missed one before', () => ask('missed')), button('Delete', () => ask('gone'))); return li; }
    const box = Object.assign(document.createElement('div'), { className: 'ask' });
    const del = () => push({ op: 'del', key: r.key });
    if (question === 'missed') {
      box.append(Object.assign(document.createElement('p'), { textContent: `Who has card ${card}: the person you missed?` }),
        button(`Yes, they have card ${card}`, () => add(i ? Math.max(list[i - 1].at + 1, r.at - 1000) : r.at - 1000)),
        button('No, they got no card', () => { ask(null); say('Then leave the taps alone. Type their time on the organiser page, under Results.'); }));
    } else if (!later) box.append(button(`Yes, delete card ${card}`, del));
    else {
      box.append(Object.assign(document.createElement('p'), { textContent: `Was card ${card} handed to anyone?` }));
      if (!r.name) box.append(button(`No, skip card ${card}`, () => push({ op: 'blank', key: r.key })));
      box.append(button('Yes, so move later times up one card', del));
    }
    box.append(button('Cancel', () => ask(null)));
    li.append(box);
    return li;
  }).reverse());
}

let touched = 0;
$('tap').addEventListener('pointerdown', (ev) => {
  if (ev.button) return;
  all = false;
  touched = performance.now();
  // When the finger landed, even if the phone was busy.
  const late = performance.now() - ev.timeStamp;
  add(now() - (late > 0 && late < 10_000 ? late : 0));
  navigator.vibrate?.(40);
});
const key = (ev) => ev.key === ' ' || ev.key === 'Enter';
$('tap').addEventListener('keydown', (ev) => { if (key(ev)) { ev.preventDefault(); if (!ev.repeat) add(now()); } });
$('tap').addEventListener('keyup', (ev) => { if (key(ev)) ev.preventDefault(); });
// Screen readers and switches press without touching.
$('tap').addEventListener('click', (ev) => { if (!ev.detail && performance.now() - touched > 1000) add(now()); });
$('all').onclick = () => { all = !all; draw(); };
$('undo').onclick = () => { const top = rows()[rows().length - 1]; if (top) push({ op: 'del', key: top.key }); };
$('clear').onclick = async () => {
  if (!$('clear').dataset.sure) { $('clear').dataset.sure = '1'; $('clear').textContent = 'Tap again to clear it'; return; }
  await send();
  await inTurn(async () => {
    try { took(await call('POST', '/organiser/line/clear', {})); } catch (e) { say(e.status ? e.message : 'No connection. Nothing was cleared.'); }
  });
  delete $('clear').dataset.sure; $('clear').textContent = 'Clear the practice';
  draw();
};
$('login').onsubmit = async (ev) => {
  ev.preventDefault();
  try { await call('POST', '/login', { password: $('login').password.value }); $('login').reset(); say(''); await send(); } catch (e) { say(e.status ? e.message : 'No connection. Try again.'); }
};
setInterval(() => { $('clock').textContent = timeOfDay(now()); }, 100);
setInterval(() => { if (!document.hidden && ($('login').hidden || !ready)) send(); }, 4000);
addEventListener('online', send);
stayAwake();
draw();
if (ready) show(true);
send();
