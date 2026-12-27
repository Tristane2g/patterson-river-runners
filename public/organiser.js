import { minSec, clock } from './handicap.js';
const $ = (id) => document.getElementById(id);
let editing = null;

async function call(method, path, body) {
  const res = await fetch('/api' + path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const out = await res.json();
  if (!res.ok) throw Object.assign(new Error(out.error), { status: res.status });
  return out;
}
const guard = (fn) => async (ev) => {
  ev?.preventDefault();
  $('msg').textContent = '';
  $('msg').classList.remove('good');
  try { await fn(ev); } catch (e) {
    $('msg').textContent = e instanceof TypeError ? 'No connection. Nothing was saved.' : e.message;
    if (e.status === 401) signedOut();
  }
};
function signedOut() { $('login').hidden = false; $('panel').hidden = true; $('logout').hidden = true; }

function openEdit(e) {
  editing = e?.id ?? null;
  const f = $('edit');
  f.reset();
  $('edit-h').textContent = e ? `Edit ${e.first} ${e.last}` : 'Add an entry';
  if (e) {
    for (const k of ['first', 'last', 'email', 'role', 'plans']) f[k].value = e[k];
    f.time.value = e.fiveK == null ? '' : minSec(e.fiveK);
    f.withdrawn.checked = !!e.withdrawn;
  }
  f.withdrawn.parentElement.hidden = !e;
  f.hidden = false;
  f.first.focus();
}

async function load() {
  const { settings, entries, open, live: scanned } = await call('GET', '/organiser');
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
  if (!Object.keys(typed).length) $('finishes').publish.checked = settings.results === '1' || scanned;
  const f = $('settings');
  f.contactEmail.value = settings.contactEmail; f.notice.value = settings.notice; f.meeting.value = settings.meeting; f.mapUrl.value = settings.mapUrl; f.facebookUrl.value = settings.facebookUrl; f.chatUrl.value = settings.chatUrl; f.open.checked = settings.open === '1';
}

$('login').onsubmit = guard(async () => { await call('POST', '/login', { password: $('login').password.value }); $('login').reset(); await load(); });
$('logout').onclick = guard(async () => { await call('POST', '/organiser/logout', {}); signedOut(); });
$('print').onclick = () => print();
$('add').onclick = () => openEdit(null);
$('cancel').onclick = () => { $('edit').hidden = true; };
$('edit').onsubmit = guard(async () => {
  const f = $('edit');
  const t = /^(\d{1,2})(?::([0-5]\d))?$/.exec(f.time.value.trim());
  const body = { first: f.first.value, last: f.last.value, email: f.email.value, role: f.role.value, plans: f.plans.value, withdrawn: f.withdrawn.checked, fiveK: t ? Number(t[1]) * 60 + Number(t[2] ?? 0) : null };
  await call(editing ? 'PUT' : 'POST', '/organiser/entries' + (editing ? `/${editing}` : ''), body);
  f.hidden = true;
  await load();
});
$('settings').onsubmit = guard(async () => {
  const f = $('settings');
  await call('POST', '/organiser/settings', { notice: f.notice.value, contactEmail: f.contactEmail.value, meeting: f.meeting.value, mapUrl: f.mapUrl.value, facebookUrl: f.facebookUrl.value, chatUrl: f.chatUrl.value, open: f.open.checked });
  await load();
  $('msg').classList.add('good');
  $('msg').textContent = 'Settings saved.';
});
$('finishes').onsubmit = guard(async () => {
  const f = $('finishes');
  const inputs = [...$('finish-rows').querySelectorAll('input')];
  await call('POST', '/organiser/results', { publish: f.publish.checked, finishes: Object.fromEntries(inputs.map((i) => [i.name, i.value])) });
  $('finish-rows').replaceChildren();
  await load();
  $('msg').classList.add('good');
  $('msg').textContent = f.publish.checked ? 'Results saved and live on the website.' : 'Results saved. They are not on the website yet.';
});
load().catch((e) => { signedOut(); if (e.status !== 401) $('msg').textContent = 'The start sheet didn’t load. Refresh to try again.'; });
