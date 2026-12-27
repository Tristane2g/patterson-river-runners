import { RACE, startSeconds, finishSeconds, projectedSeconds, clock, minSec } from './handicap.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const calc = $('calc');
let open = true;
let slowest = RACE.assumedSlowest;
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

function fiveK(from = form) {
  const m = from.min.value.trim();
  const s = from.sec.value.trim() || '0';
  if (!/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(s) || Number(s) > 59) return null;
  const t = Number(m) * 60 + Number(s);
  return t >= RACE.min5k && t <= RACE.max5k ? t : null;
}

// The race: every marker leaves at its own start time and they all reach the line together.
let at = 0.62; // how far through the race we are, 0 to 1
let playing = 0;
let runners = [];
function drawLanes() {
  if (!$('lanes')) return;
  const lanes = [...new Set([slowest, 2400, 1800, 1500, 1200])].filter((t) => t <= slowest).map((t) => ({ t }));
  const mine = fiveK(calc);
  if (mine && mine <= slowest) lanes.push({ t: mine, you: true });
  lanes.sort((a, b) => b.t - a.t);
  $('calc-out').textContent = !mine ? 'Your estimated start shows up here.'
    : `${open ? 'Estimated' : 'Final'} start ${clock(startSeconds(mine, slowest))}, with ${minSec(projectedSeconds(mine))} projected for 5.8km.`;
  runners = lanes.map(({ t, you }) => {
    const start = startSeconds(t, slowest);
    const row = el('div', you ? 'lane you' : 'lane');
    const who = el('div', 'who');
    who.append(el('b', '', clock(start)), el('span', '', you ? `You, ${minSec(t)}` : `${minSec(t)} 5km`));
    const track = el('div', 'track');
    const trail = el('div', 'trail');
    const bird = el('img', 'bird');
    bird.src = '/pelican-icon.png';
    bird.alt = '';
    track.append(trail, bird);
    row.append(who, track);
    return { start, row, trail, bird };
  });
  $('lanes').replaceChildren(...runners.map((r) => r.row));
  $('lanes').setAttribute('aria-label', `${open ? 'Estimated' : 'Final'} start by 5km time. ${lanes.map(({ t }) => `${minSec(t)} starts at ${clock(startSeconds(t, slowest))}`).join(', ')}. Everyone is due to finish at ${clock(finishSeconds(slowest))}.`);
  $('race-note').textContent = `Everyone is due at the line at ${clock(finishSeconds(slowest))}.`;
  moveTo(at);
}
function moveTo(f) {
  at = f;
  const end = finishSeconds(slowest);
  const now = RACE.startSeconds + (end - RACE.startSeconds) * f;
  for (const r of runners) {
    const p = Math.min(1, Math.max(0, (now - r.start) / (end - r.start)));
    r.bird.style.left = r.trail.style.width = `${p * 100}%`;
    r.row.classList.toggle('waiting', p === 0);
  }
  $('race-clock').textContent = clock(Math.round(now));
  $('scrub').value = f * 1000;
  $('scrub').setAttribute('aria-valuetext', clock(Math.round(now)));
}
function stop() { cancelAnimationFrame(playing); playing = 0; $('play').textContent = 'Play the run'; }
function play() {
  const from = at >= 1 ? 0 : at;
  let began;
  $('play').textContent = 'Pause';
  const step = (ts) => {
    began ??= ts;
    const f = Math.min(1, from + (ts - began) / 9000);
    moveTo(f);
    if (f < 1) playing = requestAnimationFrame(step); else stop();
  };
  playing = requestAnimationFrame(step);
}
if ($('play')) {
  $('play').addEventListener('click', () => (playing ? stop() : play()));
  $('scrub').addEventListener('input', () => { stop(); moveTo($('scrub').value / 1000); });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    new IntersectionObserver((seen, io) => {
      if (!seen.some((s) => s.isIntersecting)) return;
      io.disconnect();
      moveTo(0);
      play();
    }, { threshold: 0.6 }).observe($('lanes'));
  }
}

// Trot entries made on this device, so people can check or withdraw their own.
const saved = () => { try { return JSON.parse(localStorage.getItem('mine')) ?? []; } catch { return []; } };
const save = (tokens) => { try { localStorage.setItem('mine', JSON.stringify(tokens.slice(-20))); } catch { /* private browsing */ } };
const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
};
const problem = (err) => (err instanceof TypeError ? 'No connection. Nothing was sent, so try again.' : err.message);

function mineRow(text, token, action) {
  const row = el('p', 'mine-row');
  const btn = el('button', 'link', action);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Tap again to confirm'; return; }
    btn.disabled = true;
    try {
      await post('/api/withdraw', { token });
      save(saved().filter((t) => t !== token));
      $('bib')?.classList.remove('done');
      if (form) refresh();
      await load(true);
    } catch (err) { btn.replaceWith(el('span', 'error', problem(err))); }
  });
  row.append(el('span', '', text));
  if (action) row.append(btn);
  return row;
}
async function loadMine() {
  const box = $('trot-mine');
  if (!box || box.querySelector('[data-sure]:not(:disabled)')) return;
  const tokens = saved();
  const mine = tokens.length ? await post('/api/mine', { tokens }) : { trot: [] };
  const rows = mine.trot.map((e) => mineRow(`${e.name} ${e.start ? `${open ? 'estimated' : 'final'} start ${e.start}` : 'is helping out'}`, e.token, open && 'Withdraw'));
  box.replaceChildren(...rows);
  box.hidden = !rows.length;
}

let nextStart = 0;
function tick() {
  const left = Math.floor((nextStart - Date.now()) / 1000);
  const box = $('countdown');
  if (!box || !nextStart) return;
  box.hidden = false;
  if (left <= 0) { box.replaceChildren('We’re out there now'); return; }
  const bits = [[Math.floor(left / 86400), 'days'], [Math.floor(left / 3600) % 24, 'hrs'], [Math.floor(left / 60) % 60, 'min'], [left % 60, 'sec']];
  box.replaceChildren(...bits.map(([n, unit]) => { const s = el('span'); s.append(el('b', '', String(n)), ` ${n === 1 ? unit.replace(/s$/, '') : unit} `); return s; }));
}
function drawTuesday({ date, startsAt }) {
  nextStart = startsAt;
  $('run-day').textContent = `${new Date(`${date}T00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}, 6:00am`;
  tick();
}

const TUESDAY_TEXT = 'Come for a run with us. We’re a group of friends who do a 5.8km lap around the river every Tuesday at 6am, from the boat ramp. Run it or walk it. It’s free.';
const TROT_TEXT = 'Come and do the Pelican Trot with me. It’s a free 5.8km handicap run at Patterson River on Sunday 3 January. Be there by 8:45am for a 9am start, then stay for coffee and breakfast.';
for (const btn of document.querySelectorAll('[data-share]')) {
  const label = btn.textContent;
  btn.addEventListener('click', async () => {
    const trot = btn.dataset.share === 'trot';
    const url = `${location.origin}${trot ? '/pelican-trot' : '/'}`;
    const text = trot ? TROT_TEXT : TUESDAY_TEXT;
    try {
      if (navigator.share) return await navigator.share({ title: 'Patterson River Runners', text, url });
      await navigator.clipboard.writeText(`${text} ${url}`);
      btn.textContent = 'Invite copied, paste it to a mate';
    } catch (err) {
      if (err.name === 'AbortError') return;
      btn.textContent = `Send them ${location.host}`;
    }
    setTimeout(() => { btn.textContent = label; }, 4000);
  });
}

function refresh() {
  const volunteer = form.role.value === 'Volunteer';
  $('time').hidden = volunteer;
  const t = volunteer ? null : fiveK();
  $('bib').classList.remove('done');
  $('bib-link').hidden = true;
  $('bib-top').textContent = volunteer ? 'Helping out' : 'Your estimated start';
  $('bib-time').textContent = volunteer ? 'Thanks' : t ? clock(startSeconds(t, slowest)) : '9:–:–';
  $('bib-note').textContent = volunteer ? 'We couldn’t run it without you.'
    : t ? `${minSec(projectedSeconds(t))} projected for 5.8km. Final times are set at 8:30am on the day.` : 'Add your 5km time to see it.';
}

function drawTrotBar(s) {
  if (!$('trot-bar')) return;
  $('trot-bar').hidden = s.over && !s.results;
  if (s.results) $('trot-line').textContent = 'the results are in.';
  $('trot-go').textContent = s.results ? 'See the results' : s.open ? 'Put your name down' : 'Start list';
  $('trot-go').href = s.results ? '/results' : s.open ? '/enter' : '/start-list';
}
function drawResults({ results }) {
  if (!$('results')) return;
  $('results').hidden = !results?.length;
  $('results-note').hidden = !!results?.length;
  $('results-rows').replaceChildren(...(results ?? []).map((r) => {
    const tr = el('tr');
    tr.append(...[r.place, r.name ? r.name + (r.role === 'Walker' ? ' (walking)' : '') : 'No name yet', r.finish, r.time ?? ''].map((v) => el('td', '', String(v))));
    return tr;
  }));
}

async function load(strict) {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error();
    const s = await res.json();
    ({ open, slowest } = s);
    if (form) {
      form.hidden = !s.open;
      $('bib').hidden = !s.open && !$('bib').classList.contains('done');
      $('closed').hidden = s.open;
      if (!$('bib').classList.contains('done')) refresh();
    }
    if (!playing) drawLanes();
    $('notice').textContent = s.notice;
    $('notice').hidden = !s.notice;
    if ($('countdown')) drawTuesday(s.tuesday);
    await loadMine();
    if (s.meeting) for (const spot of document.querySelectorAll('[data-spot]')) {
      spot.textContent = s.meeting;
      if (s.mapUrl) { const a = el('a', 'pin', 'Open the map'); a.href = s.mapUrl; a.rel = 'noopener'; spot.append(' ', a); }
    }
    for (const box of document.querySelectorAll('[data-link]')) {
      const url = s[box.dataset.link];
      const a = box.querySelector('a');
      if (url) a.href = box.dataset.link === 'contactEmail' ? `mailto:${url}` : url;
      if (url && 'email' in a.dataset) a.textContent = url;
      box.hidden = !url;
    }
    drawTrotBar(s);
    drawResults(s);
    if (!$('list')) return;
    const n = s.starters.length;
    const vols = s.volunteers ? `, ${s.volunteers} helping out` : '';
    $('count').textContent = n ? `${n} starting${vols}. ${s.open ? 'These are estimates. Final times go up here at 8:30am on the day.' : 'Names are closed and these times are final.'}` : `No starters yet${vols}. Yours could be the first name on the board.`;
    const groups = new Map();
    for (const p of s.starters) groups.set(p.start, [...(groups.get(p.start) ?? []), p]);
    $('list').replaceChildren(...[...groups].map(([time, people]) => {
      const li = el('li');
      li.append(el('span', 'gun', time), el('span', 'names', people.map((p) => p.name + (p.role === 'Walker' ? ' (walking)' : '')).join(', ')));
      return li;
    }));
  } catch (err) {
    if (strict) throw err;
    if ($('count')) $('count').textContent = 'The start list didn’t load. Refresh the page to try again.';
  }
}

calc?.addEventListener('input', drawLanes);
calc?.addEventListener('submit', (ev) => ev.preventDefault());
form?.addEventListener('input', refresh);
form?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const role = form.role.value;
  const t = fiveK();
  $('error').textContent = '';
  if (role !== 'Volunteer' && !t) {
    $('error').textContent = `Enter a 5km time between ${minSec(RACE.min5k)} and ${minSec(RACE.max5k)}, for example 28 min 30 sec.`;
    form.min.focus();
    return;
  }
  if (!form.agree.checked) {
    $('error').textContent = 'Tick the box to say you’re responsible for yourself.';
    form.agree.focus();
    return;
  }
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const out = await post('/api/enter', { role, first: form.first.value, last: form.last.value, email: form.email.value, plans: form.plans.value, website: form.website.value, agree: form.agree.checked, fiveK: t });
    save([...saved(), out.token]);
    form.reset();
    refresh();
    $('bib').classList.add('done');
    $('bib-link').hidden = false;
    $('bib-top').textContent = `You’re in, ${out.first}`;
    $('bib-time').textContent = out.start ?? 'Thanks';
    $('bib-note').textContent = out.start ? 'That’s your estimated start. It can move until names close at 8:30am on the day, so check the start list then. Be there by 8:45am, whatever your start time.' : 'We’ll see you on Sunday 3 January. Be there by 8:45am.';
    $('bib').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    load();
  } catch (err) {
    $('error').textContent = problem(err);
  } finally {
    btn.disabled = false;
  }
});

if ($('countdown')) setInterval(tick, 1000);

if (form) refresh();
drawLanes();
load();
// Another entry can move everyone's time, so keep open pages current.
setInterval(() => { if (!document.hidden) load(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
