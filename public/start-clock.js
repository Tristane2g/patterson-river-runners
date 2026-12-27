import { ask } from './net.js';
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
function call(names, wait) {
  const soon = wait > CALL - 25_000 ? 'Two minutes' : 'Less than two minutes';
  if (!audio) return;
  beep(false);
  const list = names.map((n) => n.replace('.', ''));
  const said = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
  const speech = new SpeechSynthesisUtterance(`${soon}. ${said}. ${soon} to your start.`);
  speech.lang = 'en-AU';
  speechSynthesis.speak(speech);
}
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
$('sound').onclick = () => { audio ??= new AudioContext(); audio.resume(); beep(true); $('sound').textContent = 'Sound is on'; speechSynthesis.speak(new SpeechSynthesisUtterance('Sound is on.')); };
setInterval(tick, 100);
stayAwake();
if (location.hash === '#practice') load().then(pretend).then(tick);
else { setInterval(load, 15_000); load().then(tick); }
addEventListener('hashchange', () => location.reload());
