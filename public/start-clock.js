import { now, sync, timeOfDay, stayAwake } from './racetime.js';
const $ = (id) => document.getElementById(id);
const DAY = Date.parse('2027-01-03T00:00:00+11:00');
let groups = [];
let open = true;
let audio;
let beeped = 0;
const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

async function load() {
  try {
    const sent = Date.now();
    const s = await (await fetch('/api/state')).json();
    sync(s.now, sent);
    open = s.open;
    const by = new Map();
    for (const p of s.starters) by.set(p.start, [...(by.get(p.start) ?? []), p.name]);
    groups = [...by].map(([start, names]) => {
      const [h, m, sec] = start.split(':').map(Number);
      return { start, names, at: DAY + (h * 3600 + m * 60 + sec) * 1000 };
    }).sort((a, b) => a.at - b.at);
    put('note', open ? 'Start times are estimates until 8:30am on the day.' : 'Start times are final.');
  } catch { put('note', 'No signal. Still counting with the last start list.'); }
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
  if (s >= 86400) return `${Math.floor(s / 86400)} days to go`;
  if (s >= 3600) return `in ${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
  return s >= 60 ? `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `in ${s}`;
}
// A board, like departures: everyone about to go has their own countdown, however close together they are.
const LINE_UP = 60_000;
const GO = 4000;
let rows = new Map();
function tick() {
  const t = now();
  put('clock', timeOfDay(t));
  const ahead = groups.filter((g) => t < g.at + GO);
  const next = ahead.find((g) => t < g.at);
  put('next-h', !groups.length ? 'Nobody’s on the list yet' : !ahead.length ? 'Everyone’s off' : ahead[0].at - t <= LINE_UP ? 'On the line now' : 'Next off');
  const show = ahead.filter((g, i) => i < 3 || g.at - t <= LINE_UP).slice(0, 12);
  const old = rows;
  rows = new Map(show.map((g) => {
    const li = old.get(g.at) ?? document.createElement('li');
    if (!li.firstChild) li.append(...['b', 'span', 'strong'].map((x) => document.createElement(x)));
    const [when, who, count] = li.children;
    const going = t >= g.at;
    const s = Math.ceil((g.at - t) / 1000);
    li.className = going ? 'go' : s <= 10 ? 'ready' : g.at - t <= LINE_UP ? 'line' : '';
    for (const [el, text] of [[when, g.start], [who, g.names.join(', ')], [count, going ? 'GO!' : left(g.at - t)]]) if (el.textContent !== text) el.textContent = text;
    return [g.at, li];
  }));
  if ([...rows.values()].some((li, i) => $('board').children[i] !== li) || $('board').children.length !== rows.size) $('board').replaceChildren(...rows.values());
  const more = groups.filter((g) => g.at > (show.at(-1)?.at ?? Infinity)).reduce((n, g) => n + g.names.length, 0);
  put('more', more ? `${more} more to come` : '');
  // A long beep for every start. The 3, 2, 1 only when nobody else is going in the middle of it.
  const last = groups.findLast((g) => t >= g.at);
  const s = next ? Math.ceil((next.at - t) / 1000) : 99;
  const mark = last && t < last.at + 1000 ? last.at : s <= 3 && !(last && next.at - last.at < 4000) ? next.at - s * 1000 : 0;
  if (mark && mark !== beeped) { beeped = mark; beep(mark === last?.at); }
}
// See it with a crowd, any day: /start-clock#practice
function pretend() {
  const from = Math.ceil(now() / 1000) * 1000 + 15_000;
  const plan = [[0, 'Wendy P.'], [10, 'Percy P.', 'Lola P.', 'Gus P.', 'Tina P.', 'Billy P.'], [12, 'Rosie P.'], [14, 'Dev P.', 'Marg P.'], [15, 'Kev P.'], [18, 'Jo P.'], [30, 'Sal P.', 'Ned P.', 'Bea P.'], [33, 'Abe P.'], [90, 'Zara P.']];
  groups = plan.map(([s, ...names]) => ({ at: from + s * 1000, start: timeOfDay(from + s * 1000), names }));
  put('note', 'Practice with pretend names.');
}
$('sound').onclick = () => { audio ??= new AudioContext(); audio.resume(); beep(true); $('sound').textContent = 'Beeps are on'; };
setInterval(tick, 100);
stayAwake();
if (location.hash === '#practice') load().then(pretend).then(tick);
else { setInterval(load, 15_000); load().then(tick); }
addEventListener('hashchange', () => location.reload());
