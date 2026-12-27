import { ask, recall, remember, randomHex } from './net.js';
const $ = (id) => document.getElementById(id);
const card = decodeURIComponent(location.pathname.split('/')[2] ?? '');
const tokens = recall('mine', []);
// Marks this phone, so only it or an organiser can change the name it picked.
const phone = recall('phone', null) ?? randomHex(16);
remember('phone', phone);
let names = [];
let showAll = false;
let timer = 0;
let busy = false;

const post = (path, body) => ask('POST', path, { card, tokens, phone, ...body });
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const plain = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().trim();
// The list only shows a surname initial, so "Ann Able" has to find "Ann A."
function matches(name, want) {
  const n = plain(name);
  if (n.includes(want)) return true;
  const typed = want.split(/\s+/);
  const last = typed.pop();
  const parts = n.split(/\s+/);
  const theirs = parts.pop();
  return typed.length > 0 && parts.join(' ').startsWith(typed.join(' ')) && last.startsWith(theirs);
}
function drawNames() {
  const want = plain($('card-search').value);
  const found = names.filter((n) => matches(n.name, want));
  $('card-names').replaceChildren(...found.map((n) => {
    const b = document.createElement('button');
    b.className = 'name';
    b.disabled = busy;
    b.append(n.name, Object.assign(document.createElement('span'), { textContent: n.start === 'pretend' ? 'pretend runner' : `started ${n.start}` }));
    b.onclick = () => claim(n.id);
    return b;
  }));
  if (!found.length) $('card-names').textContent = 'Nobody by that name is left on the list.';
}
function draw(s) {
  names = s.names;
  $('card-top').textContent = `Card ${s.card}`;
  $('card-place').textContent = nth(s.place);
  $('card-time').textContent = s.finish ? `Finished at ${s.finish}` : 'Your time will show up here in a moment';
  $('card-practice').hidden = !s.practice;
  const you = !s.name && !showAll && s.you;
  const pick = !s.over && (s.name ? s.yours && showAll : !you);
  $('card-you').hidden = !you || s.over;
  if (you) { $('card-you-h').textContent = `Are you ${s.you.name}?`; $('card-yes').onclick = () => claim(s.you.id); }
  $('card-pick').hidden = !pick;
  $('card-done').hidden = !s.name || pick;
  $('card-over').hidden = !s.over || !!s.name;
  $('card-wrong').hidden = !s.yours;
  $('card-not').hidden = s.yours;
  $('card-keep').hidden = !s.name;
  if (s.name) $('card-keep').textContent = `Go back, ${s.name} is right`;
  if (s.name) $('card-done-h').textContent = `Nice run, ${s.name}`;
  drawNames();
  if (!s.finish && !s.over) again();
}
function again() { clearTimeout(timer); timer = setTimeout(load, 5000); }
let shown = null;
async function load() {
  if (busy) return again();
  try { shown = await post('/api/card'); $('card-error').textContent = ''; if (!busy) draw(shown); } catch (e) {
    if (e.lost) again();
    if (shown && e.lost) return; // keep showing what we had
    $('card-error').textContent = e.message;
    if (!shown) { $('card-place').textContent = '?'; $('card-time').textContent = ''; }
  }
}
async function claim(id) {
  if (busy) return;
  busy = true;
  $('card-yes').disabled = true;
  drawNames();
  $('card-error').textContent = 'Saving…';
  try {
    shown = await post('/api/card/claim', { id });
    busy = showAll = false;
    $('card-error').textContent = '';
    draw(shown);
    $('card-done-h').focus();
  } catch (e) {
    busy = false;
    $('card-error').textContent = e.lost ? 'No connection, so we couldn’t save that. Tap your name again.' : e.message;
    drawNames();
    $('card-error').scrollIntoView({ block: 'center' });
  }
  $('card-yes').disabled = false;
}
$('card-search').oninput = drawNames;
$('card-no').onclick = () => { showAll = true; draw(shown); };
$('card-keep').onclick = () => { showAll = false; draw(shown); };
$('card-wrong').onclick = () => { showAll = true; $('card-search').value = ''; draw(shown); $('card-search').focus(); };
load();
