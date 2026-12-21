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

const pct = (sec) => `${((sec - RACE.startSeconds) / projectedSeconds(slowest)) * 100}%`;
function drawLanes() {
  if (!$('lanes')) return;
  const lanes = [...new Set([slowest, 2400, 1800, 1500, 1200])].filter((t) => t <= slowest).map((t) => ({ t }));
  const mine = calc && fiveK(calc);
  if (mine) lanes.push({ t: mine, you: true });
  lanes.sort((a, b) => b.t - a.t);
  if (calc) {
    $('calc-out').textContent = mine
      ? `${open ? 'Estimated' : 'Final'} start ${clock(startSeconds(mine, slowest))}, with ${minSec(projectedSeconds(mine))} projected for 5.8km.`
      : 'Your estimated start shows up here.';
  }
  $('lanes').replaceChildren(...lanes.map(({ t, you }) => {
    const row = el('div', you ? 'lane you' : 'lane');
    const track = el('div', 'track');
    const bar = el('div', 'bar');
    bar.style.left = pct(startSeconds(t, slowest));
    const label = el('span', 'at', clock(startSeconds(t, slowest)));
    bar.append(label);
    track.append(bar);
    row.append(el('span', 'who', you ? `You, ${minSec(t)}` : `${minSec(t)} 5km`), track);
    return row;
  }), el('p', 'finish', `Everyone due ${clock(finishSeconds(slowest))}`));
  $('lanes').setAttribute('aria-label', `${open ? 'Estimated' : 'Final'} start by 5km time. ${lanes.map(({ t }) => `${minSec(t)} starts at ${clock(startSeconds(t, slowest))}`).join(', ')}. Everyone is due to finish at ${clock(finishSeconds(slowest))}.`);
}

function refresh() {
  const volunteer = form.role.value === 'Volunteer';
  $('time').hidden = volunteer;
  const t = volunteer ? null : fiveK();
  $('bib').classList.remove('done');
  $('bib-link').hidden = true;
  $('bib-top').textContent = volunteer ? 'Volunteering' : 'Your estimated start';
  $('bib-time').textContent = volunteer ? 'Thanks' : t ? clock(startSeconds(t, slowest)) : '9:–:–';
  $('bib-note').textContent = volunteer ? 'We couldn’t run it without you.'
    : t ? `${minSec(projectedSeconds(t))} projected for 5.8km. Final times are set when entries close.` : 'Add your 5km time to see it.';
}

async function load() {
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
    drawLanes();
    if (s.meeting) for (const spot of document.querySelectorAll('[data-spot]')) {
      spot.textContent = s.meeting;
      if (s.mapUrl) { const a = el('a', '', 'Open the map'); a.href = s.mapUrl; a.rel = 'noopener'; spot.append(' ', a); }
    }
    for (const box of document.querySelectorAll('[data-link]')) {
      const url = s[box.dataset.link];
      if (url) box.querySelector('a').href = url;
      box.hidden = !url;
    }
    if (!$('list')) return;
    const n = s.starters.length;
    const vols = s.volunteers ? `, ${s.volunteers} volunteering` : '';
    $('count').textContent = n ? `${n} starting${vols}. ${s.open ? 'These are estimates. Final times go up here when entries close.' : 'Entries are closed and these times are final.'}` : `No starters yet${vols}. Yours could be the first name on the board.`;
    const groups = new Map();
    for (const p of s.starters) groups.set(p.start, [...(groups.get(p.start) ?? []), p]);
    $('list').replaceChildren(...[...groups].map(([time, people]) => {
      const li = el('li');
      li.append(el('span', 'gun', time), el('span', 'names', people.map((p) => p.name + (p.role === 'Walker' ? ' (walking)' : '')).join(', ')));
      return li;
    }));
  } catch {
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
  const btn = form.querySelector('button');
  btn.disabled = true;
  try {
    const res = await fetch('/api/enter', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, first: form.first.value, last: form.last.value, email: form.email.value, plans: form.plans.value, website: form.website.value, fiveK: t }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    form.reset();
    refresh();
    $('bib').classList.add('done');
    $('bib-link').hidden = false;
    $('bib-top').textContent = `You’re in, ${out.first}`;
    $('bib-time').textContent = out.start ?? 'Thanks';
    $('bib-note').textContent = out.start ? 'That’s your estimated start. It can move until entries close, so check the start list before race day and be there before 9:00am.' : 'We’ll see you on Sunday 3 January.';
    $('bib').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    load();
  } catch (err) {
    $('error').textContent = err instanceof TypeError ? 'No connection. Your entry was not sent, so try again.' : err.message;
  } finally {
    btn.disabled = false;
  }
});

if (form) refresh();
drawLanes();
load();
// Another entry can move everyone's time, so keep open pages current.
setInterval(() => { if (!document.hidden) load(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
