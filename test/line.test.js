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
    { place: 1, name: 'Ann A.', role: 'Runner', finish: '9:57:00', time: '57:00' },
    { place: 2, name: 'Bob B.', role: 'Runner', finish: '9:57:30', time: '28:30' },
    { place: 3, name: null, role: null, finish: '9:57:30', time: null },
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
  // Started ten minutes ago at most: the wrong name.
  await send(tap('e', at('09:30:00')));
  assert.match((await scan(1, 3)).json.error, /started at/);
  time = at('23:59:59') + 1000;
  assert.equal((await scan(2, 3)).status, 403);
});
