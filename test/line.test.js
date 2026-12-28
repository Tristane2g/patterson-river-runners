import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.js';

test('tap, card, scan', async (t) => {
  const at = (hms) => Date.parse(`2027-01-03T${hms}+11:00`);
  let time = Date.parse('2026-12-29T07:00:00+11:00');
  const app = createApp({ dbPath: ':memory:', password: 'pw', now: () => time }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  let cookie = '';
  const call = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${app.address().port}${p}`, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, json: await r.json() };
  };
  const enter = async (first, last, fiveK, email = '') => (await call('POST', '/api/enter', { first, last, email, role: 'Runner', fiveK, agree: true })).json.token;
  const ann = await enter('Ann', 'Able', 3000, 'ann@example.com');
  await enter('Bob', 'Best', 1500);
  await enter('Cat', 'Cole', 1800);
  await enter('Dee', 'Dunn', 2400);
  for (const p of ['', '/name', '/clear']) assert.equal((await call('POST', `/api/organiser/line${p}`, {})).status, 401);
  assert.equal((await call('GET', '/api/organiser/cards')).status, 401);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];
  const { codes } = (await call('GET', '/api/organiser/cards')).json;
  assert.equal(new Set(codes).size, 300);
  assert.ok(!(await (await fetch(`http://127.0.0.1:${app.address().port}/finish-cards`)).text()).includes(codes[0]));
  assert.ok(!JSON.stringify((await call('GET', '/api/organiser')).json).includes('ecret'));
  const tap = (key, when) => ({ op: 'add', key: key.padEnd(10, '0'), at: when });
  const send = async (...ops) => (await call('POST', '/api/organiser/line', { ops })).json;
  const scan = async (n, id, tokens) => call('POST', id === undefined ? '/api/card' : '/api/card/claim', { card: codes[n - 1], id, tokens });
  const results = async () => (await call('GET', '/api/state')).json.results;

  // Practice, days before.
  await send(tap('p1', time));
  let c = (await scan(1)).json;
  assert.equal(c.practice, true);
  assert.equal(c.finish, '7:00:00');
  assert.ok(c.names.some((n) => n.name === 'Percy P.'));
  assert.equal((await scan(1, -1)).json.name, 'Percy P.');
  assert.equal(await results(), null);

  // The real thing starts empty.
  time = at('09:59:00');
  assert.deepEqual((await call('GET', '/api/organiser/line')).json.rows, []);
  assert.equal((await scan(1)).json.names.length, 4);
  assert.ok(!JSON.stringify((await scan(1)).json).includes('example.com'));
  assert.equal((await call('POST', '/api/card', { card: '1-zzzzz' })).status, 404);
  assert.equal((await scan(1, -1)).status, 404);
  // Out of order, sent twice, and a bad one in the middle: nothing is lost or doubled.
  const ops = [tap('b2', at('09:57:30') + 400), { op: 'add', key: '!' }, tap('a1', at('09:57:00')), tap('c3', at('09:57:30') + 900)];
  await send(...ops);
  assert.deepEqual((await send(...ops)).rows.map((r) => r.finish), ['9:57:00', '9:57:30', '9:57:30']);

  assert.equal((await scan(1, undefined, [ann])).json.you.name, 'Ann A.');
  assert.equal((await results()), null);
  assert.equal((await scan(1, 1)).json.name, 'Ann A.');
  assert.match((await scan(2, 1)).json.error, /already on card 1/);
  await scan(2, 2);
  assert.deepEqual(await results(), [
    { place: 1, name: 'Ann A.', finish: '9:57:00', time: '57:00' },
    { place: 2, name: 'Bob B.', finish: '9:57:30', time: '31:30' },
    { place: 3, name: null, finish: '9:57:30', time: null },
  ]);
  // A scan can beat the tap when the signal is slow.
  c = (await scan(4, 4)).json;
  assert.equal(c.finish, null);
  assert.equal((await call('GET', '/api/organiser/line')).json.early[0].name, 'Dee D.');
  await send(tap('d4', at('09:58:00')));
  assert.equal((await scan(4)).json.finish, '9:58:00');
  // A missed tap shifts later cards; deleting it shifts them back.
  await send(tap('x', at('09:57:10')));
  assert.equal((await results())[1].finish, '9:57:10');
  await send({ op: 'del', key: 'x'.padEnd(10, '0') });
  assert.equal((await results())[1].finish, '9:57:30');
  // An organiser can move a name, and a typed time beats a tapped one.
  await call('POST', '/api/organiser/line/name', { card: 3, id: 2 });
  assert.deepEqual((await results()).map((r) => r.name), ['Ann A.', null, 'Bob B.', 'Dee D.']);
  await call('POST', '/api/organiser/results', { finishes: { 2: '9:58:30' }, publish: true });
  assert.deepEqual((await results()).map((r) => r.name), ['Ann A.', null, 'Dee D.', 'Bob B.']);
  await call('POST', '/api/organiser/line/clear', {});
  assert.equal((await results()).length, 4);
  // Started fifteen minutes ago at most: the wrong name.
  await call('POST', '/api/organiser/line/name', { card: 1, id: null });
  await send(tap('e', at('09:30:00')));
  assert.match((await scan(1, 3)).json.error, /started at/);
  time = at('23:59:59') + 1000;
  assert.equal((await scan(2, 3)).status, 403);
});

test('race-day slips can’t spoil the results', async (t) => {
  const at = (hms) => Date.parse(`2027-01-03T${hms}+11:00`);
  let time = at('08:00:00');
  const app = createApp({ dbPath: ':memory:', password: 'pw', now: () => time }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  let cookie = '';
  const url = `http://127.0.0.1:${app.address().port}`;
  const call = async (method, p, body, headers) => {
    const r = await fetch(url + p, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, json: await r.json() };
  };
  const token = 'a'.repeat(32);
  const who = { first: 'Ann', last: 'O’Able', email: '', role: 'Runner', fiveK: 2400, agree: true };
  // A lost reply: sending again is the same entry, with any correction.
  assert.equal((await call('POST', '/api/enter', { ...who, token })).status, 200);
  assert.equal((await call('POST', '/api/enter', { ...who, fiveK: 2700, token })).json.token, token);
  assert.equal((await call('GET', '/api/state')).json.starters.length, 1);
  assert.equal((await call('POST', '/api/enter', { ...who, last: "O'Able" })).status, 409);
  await call('POST', '/api/enter', { ...who, first: 'Bob', last: 'Best', fiveK: 1500 });
  await call('POST', '/api/enter', { ...who, first: 'Cat', last: 'Cole', fiveK: 1800 });
  const soon = (await call('GET', '/api/state')).json.starters.map((s) => s.final);

  // Wrong passwords run out even from made-up addresses, and right ones never count.
  for (let i = 0; i < 30; i++) assert.equal((await call('POST', '/api/login', { password: 'pw' })).status, 200);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];

  time = at('08:31:00');
  const starts = async () => (await call('GET', '/api/state')).json.starters.map((s) => s.start);
  const final = await starts();
  assert.deepEqual(final, soon);
  // Final means final: a slower late entry, or the slowest pulling out, moves nobody else.
  assert.equal((await call('POST', '/api/organiser/entries', { ...who, first: 'Late', last: 'Larry', fiveK: 5400 })).status, 200);
  assert.deepEqual((await starts()).slice(1), final);
  await call('PUT', '/api/organiser/entries/1', { withdrawn: true });
  await call('PUT', '/api/organiser/entries/4', { withdrawn: true });
  assert.deepEqual(await starts(), final.slice(1));
  assert.equal((await call('PUT', '/api/organiser/entries/1', { withdrawn: false })).status, 200);
  assert.deepEqual(await starts(), final);

  // Two organisers: each change stands.
  await call('POST', '/api/organiser/settings', { notice: 'Hot day' });
  await call('POST', '/api/organiser/settings', { meeting: 'Here' });
  const { settings } = (await call('GET', '/api/organiser')).json;
  assert.equal(settings.notice, 'Hot day');
  assert.equal(settings.open, '1');
  await call('POST', '/api/organiser/results', { finishes: { 2: '9:55:00' } });
  await call('POST', '/api/organiser/results', { finishes: { 3: '9:56:00' } });
  for (const bad of ['57:12:45', '17:57:12', '10:02']) assert.equal((await call('POST', '/api/organiser/results', { finishes: { 1: bad } })).status, 400, bad);
  assert.deepEqual((await call('GET', '/api/organiser')).json.entries.filter((e) => e.finish).length, 2);
  await call('POST', '/api/organiser/results', { finishes: { 2: '', 3: '' } });

  assert.equal((await call('POST', '/api/organiser/settings', { cap: '40' })).status, 403);
  assert.deepEqual(await starts(), final);

  time = at('10:00:00');
  const { codes } = (await call('GET', '/api/organiser/cards')).json;
  const scan = async (n, id, phone) => call('POST', id === undefined ? '/api/card' : '/api/card/claim', { card: codes[n - 1], id, phone });
  const line = async (...ops) => (await call('POST', '/api/organiser/line', { ops })).json;
  const [a, b, c] = ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc'];
  await line({ op: 'add', key: a, at: at('09:55:00') }, { op: 'add', key: b, at: at('09:55:01') }, { op: 'add', key: c, at: at('09:56:00') });
  const [mine, theirs] = ['1'.repeat(32), '2'.repeat(32)];
  assert.equal((await scan(1, 2, mine)).json.yours, true);
  assert.equal((await scan(1, 3, theirs)).status, 409);
  assert.equal((await scan(1, null, theirs)).status, 409);
  assert.equal((await scan(1, undefined, theirs)).json.yours, false);
  assert.equal((await scan(1, 3, mine)).json.name, 'Cat C.');
  assert.equal((await scan(1, 2, mine)).json.name, 'Bob B.');
  await scan(3, 3, theirs);
  // Card 2 was a double tap nobody got. Card 3 keeps its own time.
  await line({ op: 'blank', key: b });
  assert.deepEqual((await call('GET', '/api/state')).json.results.map((r) => [r.place, r.name, r.finish]), [[1, 'Bob B.', '9:55:00'], [2, 'Cat C.', '9:56:00']]);
  // A deleted tap stays deleted when a slow copy turns up, and one timed after the day is ignored.
  await line({ op: 'del', key: b });
  assert.equal((await line({ op: 'add', key: b, at: at('09:55:01') }, { op: 'add', key: 'dddddddddd', at: at('23:59:59') + 5000 })).rows.length, 2);
  await call('POST', '/api/organiser/results', { finishes: {}, publish: false });
  assert.equal((await call('GET', '/api/state')).json.results, null);

  cookie = '';
  let blocked = 0;
  for (let i = 0; i < 230; i++) if ((await call('POST', '/api/login', { password: 'no' }, { 'x-real-ip': `203.0.113.${i}` })).status === 429) blocked++;
  assert.equal(blocked, 30);
  assert.equal((await fetch(`${url}/Enter/`, { redirect: 'manual' })).headers.get('location'), '/enter');
  assert.equal((await fetch(`${url}/nope`)).status, 404);
});

test('same names are told apart, and only one phone taps', async (t) => {
  const app = createApp({ dbPath: ':memory:', password: 'pw', now: () => Date.parse('2026-12-29T07:00:00+11:00') }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  const url = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const post = (p, body) => fetch(url + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const names = async () => (await (await fetch(`${url}/api/state`)).json()).starters.map((s) => s.name).sort();
  const enter = async (first, last) => (await (await post('/api/enter', { first, last, email: '', role: 'Runner', fiveK: 1800, agree: true })).json()).token;
  await enter('Sam', 'Lee');
  assert.deepEqual(await names(), ['Sam L.']);
  const long = await enter('Sam', 'Long');
  const lowe = await enter('sam', 'Lowe');
  await enter('Pat', 'Lee');
  assert.deepEqual(await names(), ['Pat L.', 'Sam Le.', 'Sam Lon.', 'sam Low.']);
  assert.equal((await (await post('/api/mine', { tokens: [long] })).json()).trot[0].name, 'Sam Lon.');
  for (const token of [long, lowe]) await post('/api/withdraw', { token });
  assert.deepEqual(await names(), ['Pat L.', 'Sam L.']);
  await enter('Sam', 'Leeson');
  assert.deepEqual(await names(), ['Pat L.', 'Sam Lee', 'Sam Lees.']);

  cookie = (await post('/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];
  const second = async (phone) => (await (await fetch(`${url}/api/organiser/line?phone=${phone}`, { headers: { cookie } })).json()).second;
  assert.equal(await second('one'), false);
  assert.equal(await second('two'), true);
  assert.equal(await second('one'), false);
  assert.ok((await (await fetch(`${url}/`)).text()).includes('/river-pelican-480.webp 480w'));
  assert.equal((await fetch(`${url}/river-pelican-480.webp`)).headers.get('content-type'), 'image/webp');
});
