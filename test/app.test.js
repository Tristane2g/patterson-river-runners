import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { slowest5k, startSeconds, clock } from '../public/handicap.js';
import { createApp, parseFinish } from '../server.js';
import { nextRun } from '../calendar.js';

test('start times match the January 2026 handicap sheet', () => {
  const sheet = { 50: '9:00:00', 45: '9:05:48', 43: '9:08:07', 35: '9:17:24', 33: '9:19:43', 32: '9:20:53', 31: '9:22:02', 30: '9:23:12', 29: '9:24:22', 28: '9:25:31', 27: '9:26:41', 26: '9:27:50', 25: '9:29:00', 24: '9:30:10', 23: '9:31:19', 22.3: '9:32:08', 22: '9:32:29', 21: '9:33:38', 20: '9:34:48', 19.6: '9:35:16' };
  const secs = (c) => c.split(':').reduce((n, x) => n * 60 + Number(x), 0);
  for (const [min, was] of Object.entries(sheet)) {
    const start = startSeconds(Math.round(min * 60), 50 * 60);
    assert.ok(Math.abs(start - secs(was)) <= 10, `${min} min`);
    assert.equal(start % 20, 0);
  }
  assert.equal(slowest5k([1500, 3300], true), 2845); // capped at a 55 minute lap
  assert.equal(slowest5k([1500, 3300], false), 2845);
  assert.equal(slowest5k([1500, 2700], true), 2845);
  assert.equal(slowest5k([1500, 2700], false), 2700);
});

test('entries, privacy and organiser access', async (t) => {
  const app = createApp({ dbPath: ':memory:', password: 'pw' }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  const a = { first: '=Test', last: 'Runner', email: 'a@example.com', role: 'Runner', plans: 'Coffee/Food', fiveK: 1800, agree: true };

  const ok = await call('POST', '/api/enter', a);
  assert.equal(JSON.parse(ok.text).start, '9:20:20');
  assert.equal((await call('POST', '/api/enter', { ...a, first: '=TEST' })).status, 409);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'B', fiveK: 60 })).status, 400);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'B', agree: false })).status, 400);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'Vol', role: 'Volunteer', fiveK: null })).status, 200);

  const pub = await call('GET', '/api/state');
  assert.deepEqual(JSON.parse(pub.text).helpers, ['Vol R.']);
  assert.ok(!pub.text.includes('example.com') && !pub.text.includes('Runner","last') && pub.text.includes('=Test R.'));

  for (const [m, p] of [['GET', ''], ['GET', '/entries.csv'], ['POST', '/entries'], ['PUT', '/entries/1'], ['POST', '/settings']]) {
    assert.equal((await call(m, '/api/organiser' + p)).status, 401, m + p);
  }
  assert.equal((await call('POST', '/api/login', { password: 'no' })).status, 401);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];

  assert.equal((await call('PUT', '/api/organiser/entries/1', { ...a, fiveK: 1500 })).status, 200);
  assert.match((await call('GET', '/api/organiser')).text, /9:26:00/);
  assert.match((await call('GET', '/api/organiser/entries.csv')).text, /"'=Test"/);
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, mapUrl: 'javascript:alert(1)' })).status, 400);
  // The slowest entrant sets everyone's time; closing entries makes it final.
  const starts = async () => JSON.parse((await call('GET', '/api/state')).text).starters.map((s) => s.start);
  await call('POST', '/api/organiser/entries', { ...a, first: 'Slow', fiveK: 3300 });
  assert.deepEqual(await starts(), ['9:00:00', '9:26:00']); // a slower entry pushes nobody later
  for (const cap of ['29', '200', 'abc', '']) assert.equal((await call('POST', '/api/organiser/settings', { cap })).status, 400, cap);
  assert.equal((await call('POST', '/api/organiser/settings', { cap: '50' })).status, 200);
  assert.deepEqual(await starts(), ['9:00:00', '9:21:00']);
  await call('POST', '/api/organiser/settings', { cap: '55' });
  assert.ok(!/Walker|"role"/.test((await call('GET', '/api/state')).text));
  await call('PUT', '/api/organiser/entries/3', { ...a, first: 'Slow', fiveK: 2700 });
  assert.deepEqual(await starts(), ['9:02:40', '9:26:00']);
  await call('POST', '/api/organiser/settings', { open: false });
  assert.deepEqual(await starts(), ['9:00:00', '9:23:20']);
  await call('POST', '/api/organiser/settings', { open: true });
  await call('PUT', '/api/organiser/entries/3', { ...a, first: 'Slow', fiveK: 2700, withdrawn: true });
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, facebookUrl: 'https://evil.example/' })).status, 400);
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, chatUrl: 'https://evil.example/' })).status, 400);
  assert.equal((await call('PUT', '/api/organiser/entries/1', { ...a, withdrawn: true })).status, 200);
  assert.equal(JSON.parse((await call('GET', '/api/state')).text).starters.length, 0);
  assert.equal((await call('POST', '/api/organiser/settings', { open: false, meeting: 'X' })).status, 200);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'Late' })).status, 403);
  for (const p of ['/', '/tuesday-run', '/pelican-trot', '/enter', '/start-list', '/results']) {
    const page = await call('GET', p);
    assert.equal(page.status, 200, p);
    assert.ok(!page.text.includes('{{'), p);
    for (const [, href] of page.text.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.equal((await call('GET', href)).status, 200, `${p} links to ${href}`);
  }
  assert.equal((await call('GET', '/../server.js')).status, 404);
});

test('the next Tuesday run is 6am in Melbourne, in daylight saving and out of it', () => {
  const at = (iso) => { const r = nextRun(new Date(iso)); return `${r.date} ${new Date(r.startsAt).toISOString()}`; };
  assert.equal(at('2026-12-21T22:00Z'), '2026-12-29 2026-12-28T19:00:00.000Z'); // Tuesday 9am AEDT, already run
  assert.equal(at('2026-12-28T19:30Z'), '2026-12-29 2026-12-28T19:00:00.000Z'); // Tuesday 6:30am, still on
  assert.equal(at('2026-12-28T20:00Z'), '2027-01-05 2027-01-04T19:00:00.000Z'); // Tuesday 7am, next week
  assert.equal(at('2027-04-03T00:00Z'), '2027-04-06 2027-04-05T20:00:00.000Z'); // clocks change on 4 April
  assert.equal(at('2027-10-02T00:00Z'), '2027-10-05 2027-10-04T19:00:00.000Z'); // and back on 3 October
});

test('own entries and withdrawing', async (t) => {
  const app = createApp({ dbPath: ':memory:', password: 'pw' }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, json: /json/.test(r.headers.get('content-type')) ? JSON.parse(text) : null };
  };
  const state = async () => (await call('GET', '/api/state')).json;

  const fast = (await call('POST', '/api/enter', { first: 'Fast', last: 'One', role: 'Runner', fiveK: 1200, agree: true })).json;
  const slow = (await call('POST', '/api/enter', { first: 'Slow', last: 'One', role: 'Walker', fiveK: 3600, agree: true })).json;
  const mine = (await call('POST', '/api/mine', { tokens: [fast.token, 'nope', 7, null] })).json;
  assert.deepEqual(mine.trot.map((e) => [e.name, e.start]), [['Fast O.', '9:31:40']]);
  assert.equal((await call('POST', '/api/withdraw', { token: 'f'.repeat(32) })).status, 404);
  assert.equal((await call('POST', '/api/withdraw', { token: null })).status, 404);
  assert.equal((await call('POST', '/api/withdraw', { token: slow.token })).status, 200);
  assert.deepEqual((await state()).starters.map((s) => s.start), ['9:31:40']);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];
  const org = await call('GET', '/api/organiser');
  assert.ok(!org.text.includes(fast.token));
  await call('POST', '/api/organiser/settings', { open: false, notice: 'No run this week', meeting: 'The ramp, by the river' });
  assert.equal((await state()).notice, 'No run this week');
  assert.equal((await call('POST', '/api/tuesday', { first: 'A', last: 'B' })).status, 404); // Tuesdays take no names
  assert.equal((await call('POST', '/api/withdraw', { token: fast.token })).status, 403);

  const cal = (await call('GET', '/tuesday.ics')).text;
  assert.match(cal, /DTSTART;TZID=Australia\/Melbourne:\d{8}T060000\r\n/);
  assert.match(cal, /LOCATION:The ramp\\, by the river\r\n/);
  assert.match((await call('GET', '/pelican-trot.ics')).text, /:20270103T090000\r\n/);
  const css = await call('GET', '/style.css');
  assert.equal((await fetch(`${base}/style.css`, { headers: { 'if-none-match': css.headers.get('etag') } })).status, 304);
});

test('entries close themselves at 8:30am on race day, then results go up', async (t) => {
  let time = Date.parse('2027-01-02T21:29:59Z'); // 8:29:59am in Melbourne
  const app = createApp({ dbPath: ':memory:', password: 'pw', now: () => time }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  const base = `http://127.0.0.1:${app.address().port}`;
  let cookie = '';
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, json: await r.json() };
  };
  const state = async () => (await call('GET', '/api/state')).json;
  const a = (await call('POST', '/api/enter', { first: 'Ann', last: 'Able', role: 'Walker', email: 'ann@example.com', fiveK: 2700, agree: true })).json;
  await call('POST', '/api/enter', { first: 'Bob', last: 'Best', role: 'Runner', fiveK: 1500, agree: true });
  await call('POST', '/api/enter', { first: 'No', last: 'Show', role: 'Runner', fiveK: 1800, agree: true });
  assert.equal((await state()).open, true);
  assert.equal((await call('POST', '/api/organiser/results', { finishes: {} })).status, 401);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];
  assert.equal((await call('POST', '/api/organiser/results', { finishes: { 1: '9:52:00' } })).status, 400);

  time += 1000;
  assert.equal((await state()).open, false);
  assert.deepEqual((await state()).starters.map((s) => s.start), ['9:00:00', '9:17:20', '9:23:20']);
  assert.equal((await call('POST', '/api/enter', { first: 'Late', last: 'One', role: 'Runner', fiveK: 1500, agree: true })).status, 403);
  assert.equal((await call('POST', '/api/withdraw', { token: a.token })).status, 403);

  const save = (finishes, publish) => call('POST', '/api/organiser/results', { finishes, publish });
  assert.match((await save({ 1: '9:52:10', 2: '9:20' }, true)).json.error, /Bob Best/);
  assert.equal((await state()).results, null); // a bad row saves nothing
  await save({ 1: '9:52:10', 2: '51:12', 3: '' }, false);
  assert.equal((await state()).results, null);
  await save({}, true);
  assert.deepEqual((await state()).results, [
    { place: 1, name: 'Bob B.', finish: '9:51:12', time: '27:52' },
    { place: 2, name: 'Ann A.', finish: '9:52:10', time: '52:10' },
  ]);
  assert.equal((await state()).over, false);
  time = Date.parse('2027-01-03T13:00:00Z');
  assert.equal((await state()).over, true);
  assert.equal(parseFinish('1:02:03'), parseFinish('10:02:03'));
  assert.throws(() => parseFinish('soon'));

  assert.equal((await call('POST', '/api/organiser/settings', { open: true, contactEmail: 'nope' })).status, 400);
  await call('POST', '/api/organiser/settings', { open: true, contactEmail: 'hello@example.com' });
  assert.equal((await state()).contactEmail, 'hello@example.com');
});

test('other addresses lead to the main one', async (t) => {
  const app = createApp({ dbPath: ':memory:', password: 'pw', home: 'https://club.example' }).listen(0);
  t.after(() => { app.closeAllConnections(); app.close(); });
  await once(app, 'listening');
  const go = (p, host) => fetch(`http://127.0.0.1:${app.address().port}${p}`, { redirect: 'manual', headers: { 'x-forwarded-host': host } });
  assert.equal((await go('/enter', 'www.club.example')).headers.get('location'), 'https://club.example/enter');
  assert.equal((await go('//evil.example/x', 'www.club.example')).headers.get('location'), 'https://club.example/');
  assert.equal((await go('/enter', 'club.example')).status, 200);
  assert.equal((await go('/health', 'anything')).status, 200);
  assert.equal((await go('/api/state', 'www.club.example')).status, 200);
});
