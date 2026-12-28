import { RACE, startSeconds, finishSeconds, projectedSeconds, clock, minSec } from './handicap.js';
import { ask, recall, remember, randomHex } from './net.js';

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
let field = slowest;
function drawLanes() {
  if (!$('lanes')) return;
  const mine = fiveK(calc);
  field = open && mine ? Math.max(slowest, mine) : slowest; // a slower entry would become the first starter
  const lanes = [...new Set([field, 2400, 1800, 1500, 1200])].filter((t) => t <= field).map((t) => ({ t }));
  if (mine && mine <= field) lanes.push({ t: mine, you: true });
  lanes.sort((a, b) => b.t - a.t);
  $('calc-out').textContent = !mine ? 'Your estimated start shows up here.'
    : `${open ? 'Estimated' : 'Final'} start ${clock(startSeconds(mine, field))}, with ${minSec(projectedSeconds(mine))} projected for 5.8km.`;
  runners = lanes.map(({ t, you }) => {
    const start = startSeconds(t, field);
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
  $('lanes').setAttribute('aria-label', `${open ? 'Estimated' : 'Final'} start by 5km time. ${lanes.map(({ t }) => `${minSec(t)} starts at ${clock(startSeconds(t, field))}`).join(', ')}. Everyone is due to finish at ${clock(finishSeconds(field))}.`);
  $('race-note').textContent = `Everyone is due at the line at ${clock(finishSeconds(field))}.`;
  moveTo(at);
}
function moveTo(f) {
  at = f;
  const end = finishSeconds(field);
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
const saved = () => recall('mine', []);
const save = (tokens) => remember('mine', [...new Set(tokens)].slice(-50));

function mineRow(text, token, action) {
  const row = el('p', 'mine-row');
  const btn = el('button', 'link', action);
  btn.type = 'button';
  const rest = () => { delete btn.dataset.sure; btn.textContent = action; };
  btn.addEventListener('click', async () => {
    if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Tap again to confirm'; setTimeout(() => { if (!btn.disabled) rest(); }, 5000); return; }
    btn.disabled = true;
    try {
      await ask('POST', '/api/withdraw', { token });
      save(saved().filter((t) => t !== token));
      await load();
    } catch (err) {
      btn.disabled = false;
      rest();
      row.querySelector('.error')?.remove();
      row.append(el('span', 'error', err.lost ? 'We couldn’t confirm that. Check the start list, then try again.' : err.message));
    }
  });
  row.append(el('span', '', text));
  if (action) row.append(btn);
  return row;
}
let mineDrawn = '';
async function loadMine() {
  const box = $('trot-mine');
  if (!box) return;
  const tokens = saved();
  const mine = tokens.length ? await ask('POST', '/api/mine', { tokens }) : { trot: [] };
  if (doneToken) drawDone(mine.trot.find((e) => e.token === doneToken));
  // Only redraw when something changed, so nobody loses their place.
  const look = JSON.stringify([open, mine.trot]);
  if (look === mineDrawn) return;
  mineDrawn = look;
  box.replaceChildren(...mine.trot.map((e) => mineRow(`${e.name} ${e.start ? `${open ? 'estimated' : 'final'} start ${e.start}` : 'is helping out'}`, e.token, open && 'Withdraw')));
  box.hidden = !mine.trot.length;
}
// The card after entering: keep its time current, because later entries can move it.
let doneToken = '';
function drawDone(e) {
  const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  if (!e) { doneToken = ''; $('bib').hidden = !open; return refresh(); }
  put('bib-time', e.start ?? 'Thanks');
  put('bib-note', !e.start ? 'We’ll see you on Sunday 3 January at the Patterson River boat ramp, Carrum. Be there by 8:45am.'
    : open ? 'That’s your estimated start. It could get earlier or later, even by 20 minutes, until names close at 8:30am on the day. Check the start list then. Be at the Patterson River boat ramp, Carrum, by 8:45am, whatever your start time.'
      : 'That’s your final start. Be at the boat ramp by 8:45am.');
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
  if (doneToken) { doneToken = ''; }
  $('bib').classList.remove('done');
  $('bib-link').hidden = true;
  const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  put('bib-top', volunteer ? 'Helping out' : 'Your estimated start');
  put('bib-time', volunteer ? 'Thanks' : t ? clock(startSeconds(t, slowest)) : '9:–:–');
  put('bib-note', volunteer ? 'We couldn’t run it without you.'
    : t ? `${minSec(projectedSeconds(t))} projected for 5.8km. Final times are set at 8:30am on the day.` : 'Add your 5km time to see it.');
}

function drawTrotBar(s) {
  const done = !!s.results?.length;
  for (const a of document.querySelectorAll('main a[href="/enter"]:not(#trot-go)')) a.hidden = !s.open;
  if (!$('trot-bar')) return;
  $('trot-bar').hidden = s.over && !done;
  if (done) $('trot-line').textContent = 'the results are in.';
  $('trot-go').textContent = done ? 'See the results' : s.open ? 'Put your name down' : 'Start list';
  $('trot-go').href = done ? '/results' : s.open ? '/enter' : '/start-list';
}
function drawResults({ results, over }) {
  if (!$('results')) return;
  if (over) $('results-note').textContent = 'There are no results up at the moment.';
  $('results').hidden = !results?.length;
  $('results-note').hidden = !!results?.length;
  $('results-rows').replaceChildren(...(results ?? []).map((r) => {
    const tr = el('tr');
    tr.append(...[r.place, r.name ? r.name + (r.role === 'Walker' ? ' (walking)' : '') : 'No name yet', r.finish, r.time ?? ''].map((v) => el('td', '', String(v))));
    return tr;
  }));
}

let spotsDrawn = '';
async function load() {
  try {
    const s = await ask('GET', '/api/state');
    ({ open, slowest } = s);
    if (form) {
      form.hidden = !s.open;
      $('bib').hidden = !s.open && !doneToken;
      $('closed').hidden = s.open;
      if (!doneToken) refresh();
    }
    if (!playing) drawLanes();
    $('notice').textContent = s.notice;
    $('notice').hidden = !s.notice;
    if ($('countdown')) drawTuesday(s.tuesday);
    await loadMine();
    const spots = `${s.meeting} ${s.mapUrl}`;
    if (s.meeting && spots !== spotsDrawn) for (const spot of document.querySelectorAll('[data-spot]')) {
      spotsDrawn = spots;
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
    const vols = s.helpers.length ? `, ${s.helpers.length} helping out` : '';
    $('helpers').hidden = !s.helpers.length;
    $('helper-names').textContent = s.helpers.join(', ');
    $('count').textContent = n ? `${n} starting${vols}. ${s.open ? 'These are estimates. Final times go up here at 8:30am on the day.' : 'Names are closed and these times are final.'}` : `No starters yet${vols}. ${s.open ? 'Yours could be the first name on the board.' : 'Names are closed.'}`;
    const groups = new Map();
    for (const p of s.starters) groups.set(p.start, [...(groups.get(p.start) ?? []), p]);
    $('list').replaceChildren(...[...groups].map(([time, people]) => {
      const li = el('li');
      li.append(el('span', 'gun', time), el('span', 'names', people.map((p) => p.name + (p.role === 'Walker' ? ' (walking)' : '')).join(', ')));
      return li;
    }));
  } catch {
    if ($('count') && !$('list').children.length) $('count').textContent = 'The start list didn’t load. Refresh the page to try again.';
  }
}

calc?.addEventListener('input', drawLanes);
calc?.addEventListener('submit', (ev) => ev.preventDefault());
form?.addEventListener('input', () => { $('sent').textContent = ''; refresh(); });
// Minutes and seconds are two small boxes. Typing or pasting 28:30, 28.30 or 2830 into the first fills both.
for (const f of [calc, form]) f?.min.addEventListener('input', () => {
  const v = f.min.value.trim();
  const m = /^(\d{1,2})[:.,\s](\d{0,2})$/.exec(v) ?? /^(\d{2})(\d{1,2})$/.exec(v);
  if (!m) return;
  f.min.value = m[1];
  if (m[2]) f.sec.value = m[2];
  f.sec.focus();
});
let attempt = null;
const button = form?.querySelector('[type=submit]');
form?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (button.disabled) return;
  const role = form.role.value;
  const t = role === 'Volunteer' ? null : fiveK();
  const stopAt = (field, text) => { $('error').textContent = text; field.focus(); };
  $('error').textContent = $('sent').textContent = '';
  if (!form.first.value.trim()) return stopAt(form.first, 'Enter a first name.');
  if (!form.last.value.trim()) return stopAt(form.last, 'Enter a surname, or just an initial.');
  if (role !== 'Volunteer' && !t) return stopAt(form.min, `Enter a 5km time between ${minSec(RACE.min5k)} and ${minSec(RACE.max5k)}, for example 28 min 30 sec.`);
  if (!form.agree.checked) return stopAt(form.agree, 'Tick the box to say you’re responsible for yourself.');
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Sending…';
  // This phone makes the entry's private key and keeps it first. If the reply is lost, sending again finds the same entry.
  const who = JSON.stringify([form.first.value.trim(), form.last.value.trim()]);
  if (attempt?.who !== who) attempt = { who, token: randomHex(16) };
  const { token } = attempt;
  save([...saved(), token]);
  try {
    const out = await ask('POST', '/api/enter', { token, role, first: form.first.value, last: form.last.value, email: form.email.value, plans: form.plans.value, website: form.website.value, agree: form.agree.checked, fiveK: t });
    attempt = null;
    form.reset();
    refresh();
    doneToken = token;
    $('bib').classList.add('done');
    $('bib-link').hidden = false;
    $('bib-top').textContent = `✓ You’re in, ${out.first}!`;
    $('sent').textContent = `✓ Done. ${out.first} is on the list.`;
    drawDone(out);
    $('bib').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    load();
  } catch (err) {
    $('error').textContent = err.lost ? 'No connection, so we can’t tell if that went through. Tap the button again. It won’t put you down twice.' : err.message;
    if (err.lost) attempt.lost = true;
    else if (!attempt.lost) save(saved().filter((x) => x !== token));
    load();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});
if (button) { button.disabled = false; button.textContent = 'Put my name down'; }

if ($('countdown')) setInterval(tick, 1000);

if (form) refresh();
drawLanes();
load();
// Another entry can move everyone's time, so keep open pages current.
setInterval(() => { if (!document.hidden) load(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
