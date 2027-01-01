import { ask, recall, remember } from './net.js';
import { CLOSES_AT } from './handicap.js';
import { now, sync, timeOfDay, stayAwake } from './racetime.js';
const $ = (id) => document.getElementById(id);
const DAY = Date.parse('2027-01-03T00:00:00+11:00');
let groups = [];
let starters = null;
let practice = false;
let closed = false;
let audio;
let beeped = 0;
const together = (names) => names.map((n) => n.replace(/ (?=\S+$)/, '\u00a0')).join(', '); // keep the initial with its name
const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

async function load() {
  try {
    const sent = Date.now();
    const s = await ask('GET', '/api/state', undefined, 10_000);
    sync(s.now, sent);
    if (practice) return;
    ({ starters } = s);
    closed = !s.open;
    group();
    put('note', s.open ? 'Start times are estimates until 8:30am on the day.' : 'Start times are final.');
  } catch { put('note', starters ? 'No signal. Still counting with the last start list.' : 'No signal yet. Still trying.'); }
}
// If signal drops before entries close, the final times still apply from 8:30am.
function group() {
  closed ||= now() >= CLOSES_AT;
  const by = new Map();
  for (const p of starters) { const start = (closed && p.final) || p.start; by.set(start, [...(by.get(start) ?? []), p.name]); }
  groups = [...by].map(([start, names]) => {
    const [h, m, sec] = start.split(':').map(Number);
    return { start, names, at: DAY + (h * 3600 + m * 60 + sec) * 1000 };
  }).sort((a, b) => a.at - b.at);
}
function beep(high) {
  if (!audio) return;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.frequency.value = high ? 1320 : 780;
  g.gain.value = 0.25;
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + (high ? 0.5 : 0.15));
}
function left(ms) {
  const s = Math.ceil(ms / 1000);
  if (s >= 86400) return s < 172800 ? '1 day to go' : `${Math.floor(s / 86400)} days to go`;
  if (s >= 3600) return `in ${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
  return s >= 60 ? `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `in ${s}`;
}
// A board, like departures: everyone about to go has their own countdown, however close together they are.
// The two-minute call goes out 10 seconds early, halfway between starts, so it never talks over a go beep.
const CALL = 130_000;
const GO = 5000;
const called = new Set();
const speech = window.speechSynthesis; // some in-app browsers don't have it
function call(names, wait) {
  if (!audio) return;
  beep(false);
  // First names are easiest to catch. Add the initial only when someone else shares it.
  const firstOf = (n) => n.slice(0, n.lastIndexOf(' '));
  const all = groups.flatMap((g) => g.names.map(firstOf));
  const list = names.map((n) => (all.filter((x) => x === firstOf(n)).length > 1 ? n.replace('.', '') : firstOf(n)));
  const busy = speech?.speaking || speech?.pending;
  // Each name on its own, with a pause after it. Small groups get a second go, unless it's still reading the last one.
  say(wait > CALL - 25_000 ? 'Two minutes to go.' : 'Less than two minutes to go.', ...list);
  if (list.length <= 4 && !busy) say('Again.', ...list);
}
// Every device comes with different voices. Use the best Australian one unless someone picks another.
const voices = () => speech?.getVoices?.().filter((v) => /^en/i.test(v.lang)) ?? [];
const aussie = (v) => /^en[-_]AU/i.test(v.lang);
const score = (v) => (aussie(v) ? 100 : 0) + (/natural|premium|siri/i.test(v.name) ? 20 : /enhanced|neural/i.test(v.name) ? 15 : /google|online|network/i.test(v.name) ? 10 : 0) + (/^en[-_]GB/i.test(v.lang) ? 5 : 0);
const sorted = () => voices().sort((a, b) => score(b) - score(a));
let choice = recall('voice', '');
const voice = () => sorted().find((v) => v.voiceURI === choice) ?? sorted()[0];
let lines = []; // kept, because some browsers drop a line halfway if nothing holds on to it
function say(...texts) {
  if (choice === 'none' || !speech) return;
  lines = lines.slice(-60);
  for (const text of texts) {
    const line = new SpeechSynthesisUtterance(text);
    const v = voice();
    if (v) line.voice = v;
    line.lang = v?.lang ?? 'en-AU';
    line.rate = 0.9;
    lines.push(line);
    speech.speak(line);
  }
}
function listVoices() {
  const list = sorted();
  const box = $('voice');
  box.replaceChildren(...list.map((v) => new Option(`${v.name.replace(/^Microsoft | Online \(Natural\).*| - English.*/g, '')}${aussie(v) ? ' (Australian)' : ` (${v.lang})`}`, v.voiceURI)), new Option('No voice, just beeps', 'none'));
  box.value = choice === 'none' ? 'none' : voice()?.voiceURI ?? 'none';
  $('voice-note').textContent = list.length && !list.some(aussie) ? 'No Australian voice on this device.' : '';
}
speech?.addEventListener?.('voiceschanged', listVoices);
listVoices();
$('voice').onchange = () => {
  choice = $('voice').value;
  remember('voice', choice);
  speech?.cancel?.();
  say('Two minutes to go.', 'Wendy.', 'Percy.', 'Lola.');
};
let rows = new Map();
function tick() {
  const t = now();
  if (starters && !practice && !closed && t >= CLOSES_AT) group();
  put('clock', timeOfDay(t));
  const ahead = groups.filter((g) => t < g.at + GO);
  const next = ahead.find((g) => t < g.at);
  put('next-h', !starters && !practice ? 'Loading the start list' : !groups.length ? 'Nobody’s on the list yet' : !ahead.length ? 'Everyone’s off' : ahead[0].at - t <= CALL ? 'Get to the start' : 'Next off');
  const show = ahead.filter((g, i) => i < 3 || g.at - t <= CALL).slice(0, 12);
  const old = rows;
  rows = new Map(show.map((g) => {
    const li = old.get(g.at) ?? document.createElement('li');
    if (!li.firstChild) li.append(...['b', 'span', 'strong'].map((x) => document.createElement(x)));
    const [when, who, count] = li.children;
    const going = t >= g.at;
    const s = Math.ceil((g.at - t) / 1000);
    who.className = g.names.length > 5 ? 'many' : '';
    li.className = going ? 'go' : s <= 20 ? 'ready' : g.at - t <= CALL ? 'line' : '';
    for (const [el, text] of [[when, g.start], [who, together(g.names)], [count, going ? 'GO!' : left(g.at - t)]]) if (el.textContent !== text) el.textContent = text;
    return [g.at, li];
  }));
  if ([...rows.values()].some((li, i) => $('board').children[i] !== li) || $('board').children.length !== rows.size) $('board').replaceChildren(...rows.values());
  const more = groups.filter((g) => g.at > (show[show.length - 1]?.at ?? Infinity)).reduce((n, g) => n + g.names.length, 0);
  put('more', more ? `${more} more to come` : '');
  for (const g of ahead) {
    const wait = g.at - t;
    if (wait > CALL || wait < 60_000 || called.has(g.at)) continue;
    called.add(g.at);
    call(g.names, wait);
  }
  const calling = ahead.find((g) => g.at - t <= CALL && g.at - t > CALL - 15_000);
  $('call').hidden = !calling;
  document.body.classList.toggle('calling', !!calling);
  $('call').classList.toggle('many', calling?.names.length > 4);
  if (calling) put('call-who', together(calling.names));
  // Three short beeps, then a long one for go.
  const last = groups.filter((g) => t >= g.at).pop();
  const s = next ? Math.ceil((next.at - t) / 1000) : 99;
  const mark = last && t < last.at + 1000 ? last.at : s <= 3 ? next.at - s * 1000 : 0;
  if (mark && mark !== beeped) { beeped = mark; beep(mark === last?.at); }
}
// See it with a crowd, any day: /start-clock#practice
function pretend() {
  practice = true;
  const from = Math.ceil(now() / 1000) * 1000 + 15_000;
  const plan = [[0, 'Wendy P.'], [20, 'Percy P.', 'Lola P.', 'Gus P.', 'Tina P.', 'Billy P.'], [40, 'Rosie P.'], [60, 'Dev P.', 'Marg P.'], [130, 'Sal P.', 'Ned P.', 'Bea P.'], [150, 'Abe P.'], [210, 'Zara P.']];
  groups = plan.map(([s, ...names]) => ({ at: from + s * 1000, start: timeOfDay(from + s * 1000), names }));
  put('note', 'Practice with pretend names.');
}
// Phones silence a page that's been in the background, so wake the sound when it's back.
for (const ev of ['visibilitychange', 'click']) document.addEventListener(ev, () => { if (!document.hidden && audio?.state !== 'running') audio?.resume(); });
$('sound').onclick = () => { audio ??= new AudioContext(); audio.resume(); beep(true); $('sound').textContent = 'Sound is on'; say('Sound is on.'); listVoices(); $('voice-box').hidden = false; };
setInterval(tick, 100);
stayAwake();
if (location.hash === '#practice') load().then(pretend).then(tick);
else { setInterval(load, 15_000); load().then(tick); }
addEventListener('hashchange', () => location.reload());
