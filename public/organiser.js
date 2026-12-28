import { minSec, clock } from './handicap.js';
import { ask } from './net.js';
const $ = (id) => document.getElementById(id);
let editing = null;

const call = (method, path, body) => ask(method, '/api' + path, body);
function say(text, good) {
  $('msg').textContent = text;
  $('msg').classList.toggle('good', !!good);
  if (text) $('msg').scrollIntoView({ block: 'center' });
}
// One thing at a time, so a double tap can't save twice.
let busy = false;
const guard = (fn) => async (ev) => {
  ev?.preventDefault();
  if (busy) return;
  busy = true;
  say('');
  try { await fn(ev); } catch (e) {
    say(e.lost ? 'No connection, so we can’t tell if that saved. Refresh to check, then try again.' : e.message ?? 'Something went wrong. Refresh and try again.');
    if (e.status === 401) signedOut();
  }
  busy = false;
};
// Only what was changed gets sent, so two of us can work on this page at once.
const boxes = (form) => [...form.elements].filter((i) => i.name);
const start = (i, v) => {
  if (i.type === 'checkbox') i.checked = i.defaultChecked = !!v;
  else if (i.tagName === 'SELECT') { for (const o of i.options) o.defaultSelected = o.value === v; i.value = v; }
  else i.value = i.defaultValue = v;
};
const changed = (i) => (i.type === 'checkbox' ? i.checked !== i.defaultChecked : i.tagName === 'SELECT' ? !i.selectedOptions[0]?.defaultSelected : i.value !== i.defaultValue);
const changes = (form) => Object.fromEntries(boxes(form).filter(changed).map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value]));
function signedOut() { $('login').hidden = false; $('panel').hidden = true; $('logout').hidden = true; }

function openEdit(e) {
  editing = e?.id ?? null;
  const f = $('edit');
  f.reset();
  $('edit-h').textContent = e ? `Edit ${e.first} ${e.last}` : 'Add an entry';
  const was = e ?? { first: '', last: '', email: '', role: 'Runner', plans: '' };
  for (const k of ['first', 'last', 'email', 'role', 'plans']) start(f[k], was[k]);
  start(f.time, was.fiveK == null ? '' : minSec(was.fiveK));
  start(f.withdrawn, was.withdrawn);
  f.withdrawn.parentElement.hidden = !e;
  f.hidden = false;
  f.first.focus();
}

async function load() {
  const { settings, entries, open, ended, live: scanned } = await call('GET', '/organiser');
  $('login').hidden = true; $('panel').hidden = false; $('logout').hidden = false;
  $('start-h').textContent = open ? 'Est. start' : 'Final start';
  const live = entries.filter((e) => !e.withdrawn);
  const count = (list, word) => `${list.length} ${word}${list.length === 1 ? '' : 's'}`;
  $('total').textContent = `${count(live.filter((e) => e.fiveK != null), 'starter')}, ${count(live.filter((e) => e.fiveK == null), 'volunteer')}`;
  $('rows').replaceChildren(...entries.map((e) => {
    const tr = document.createElement('tr');
    if (e.withdrawn) tr.className = 'out';
    const cells = [e.start ?? '', `${e.first} ${e.last}`, e.withdrawn ? 'Withdrawn' : e.role, e.fiveK == null ? '' : minSec(e.fiveK), e.projected ?? '', e.email, e.plans];
    cells.forEach((c, i) => { const td = tr.insertCell(); td.textContent = c; if (i > 4) td.className = 'np'; });
    const td = tr.insertCell(); td.className = 'np';
    const b = document.createElement('button'); b.className = 'link'; b.textContent = 'Edit'; b.setAttribute('aria-label', `Edit ${e.first} ${e.last}`);
    b.onclick = () => openEdit(e);
    td.append(b);
    return tr;
  }));
  // Keep anything typed but not saved yet.
  const typed = Object.fromEntries([...$('finish-rows').querySelectorAll('input')].filter((i) => i.value !== i.defaultValue).map((i) => [i.name, i.value]));
  $('finish-rows').replaceChildren(...live.filter((e) => e.fiveK != null).map((e) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const time = e.finish == null ? '' : clock(e.finish);
    input.name = e.id; input.defaultValue = time; input.value = typed[e.id] ?? time; input.placeholder = e.tapped ?? '9:57:12'; input.autocomplete = 'off';
    label.append(`${e.first} ${e.last}, started ${e.start}`, input);
    return label;
  }));
  const show = $('finishes').publish;
  if (!changed(show)) start(show, settings.results === '1' || (scanned && settings.results !== 'hide'));
  const f = $('settings');
  for (const i of boxes(f)) if (!changed(i)) start(i, i.name === 'open' ? open : settings[i.name]);
  f.open.disabled = ended;
  f.cap.disabled = ended;
}

$('login').onsubmit = guard(async () => { await call('POST', '/login', { password: $('login').password.value }); $('login').reset(); await load(); });
$('logout').onclick = guard(async () => { await call('POST', '/organiser/logout', {}); try { localStorage.removeItem('line'); } catch { /* private browsing */ } signedOut(); });
// Entries may have closed since this page was opened, so get the latest times first.
$('print').onclick = guard(async () => { await load(); print(); });
$('csv').onclick = guard(async () => { await call('GET', '/organiser'); location.href = '/api/organiser/entries.csv'; });
$('add').onclick = () => openEdit(null);
$('cancel').onclick = () => { $('edit').hidden = true; };
$('edit').onsubmit = guard(async () => {
  const f = $('edit');
  const { time, ...body } = editing ? changes(f) : { ...Object.fromEntries(boxes(f).map((i) => [i.name, i.value])), withdrawn: false };
  if (time != null) {
    const t = /^(\d{1,2})(?:[:.]([0-5]\d))?$/.exec(time.trim());
    if (time.trim() && !t) throw new Error('Type the 5km time as minutes and seconds, like 28:30.');
    body.fiveK = t ? Number(t[1]) * 60 + Number(t[2] ?? 0) : null;
  }
  await call(editing ? 'PUT' : 'POST', '/organiser/entries' + (editing ? `/${editing}` : ''), body);
  f.hidden = true;
  await load();
  say('Entry saved.', true);
});
$('settings').onsubmit = guard(async () => {
  const f = $('settings');
  await call('POST', '/organiser/settings', changes(f));
  for (const i of boxes(f)) start(i, i.type === 'checkbox' ? i.checked : i.value);
  await load();
  say('Settings saved.', true);
});
$('finishes').onsubmit = guard(async () => {
  const f = $('finishes');
  const typed = [...$('finish-rows').querySelectorAll('input')].filter(changed);
  const { shown } = await call('POST', '/organiser/results', { ...(changed(f.publish) && { publish: f.publish.checked }), finishes: Object.fromEntries(typed.map((i) => [i.name, i.value])) });
  start(f.publish, shown);
  $('finish-rows').replaceChildren();
  await load();
  say(shown ? 'Results saved and live on the website.' : 'Results saved. They are not on the website yet. To show them, tick “Show results on the website” and save again.', true);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('panel').hidden && !busy) load().catch(() => {}); });
load().catch((e) => { signedOut(); if (e.status !== 401) $('msg').textContent = 'The start sheet didn’t load. Refresh to try again.'; });
