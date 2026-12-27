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
  o.stop(audio.currentTime + (high ? 0.6 : 0.15));
}
function left(ms) {
  const s = Math.ceil(ms / 1000);
  if (s >= 86400) return `${Math.floor(s / 86400)} days to go`;
  if (s >= 3600) return `in ${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
  return s >= 60 ? `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `in ${s}`;
}
function tick() {
  const t = now();
  put('clock', timeOfDay(t));
  const going = groups.findLast((g) => t >= g.at && t < g.at + 4000);
  const next = groups.find((g) => t < g.at);
  document.body.classList.toggle('go', !!going);
  const show = going ?? next;
  put('next-h', !groups.length ? 'Nobody’s on the list yet' : going ? 'Go!' : next ? `Next off at ${next.start}` : 'Everyone’s off');
  put('who', show ? show.names.join(', ') : '');
  put('left', !going && next ? left(next.at - t) : '');
  const after = groups.filter((g) => t < g.at && g !== show).slice(0, 5).map((g) => `${g.start}  ${g.names.join(', ')}`);
  if ($('after').dataset.now !== after.join('|')) {
    $('after').dataset.now = after.join('|');
    $('after').replaceChildren(...after.map((x) => Object.assign(document.createElement('li'), { textContent: x })));
  }
  const s = next ? Math.ceil((next.at - t) / 1000) : 99;
  const mark = going ? going.at : s <= 3 ? next.at - s * 1000 : 0;
  if (mark && mark !== beeped) { beeped = mark; beep(!!going); }
}
$('sound').onclick = () => { audio ??= new AudioContext(); audio.resume(); beep(true); $('sound').textContent = 'Beeps are on'; };
setInterval(tick, 100);
setInterval(load, 15_000);
stayAwake();
load().then(tick);
