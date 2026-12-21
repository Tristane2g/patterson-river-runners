import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { slowest5k, startSeconds, clock } from '../public/handicap.js';
import { createApp } from '../server.js';

test('start times match the January 2026 handicap sheet', () => {
  const sheet = { 50: '9:00:00', 45: '9:05:48', 43: '9:08:07', 35: '9:17:24', 33: '9:19:43', 32: '9:20:53', 31: '9:22:02', 30: '9:23:12', 29: '9:24:22', 28: '9:25:31', 27: '9:26:41', 26: '9:27:50', 25: '9:29:00', 24: '9:30:10', 23: '9:31:19', 22.3: '9:32:08', 22: '9:32:29', 21: '9:33:38', 20: '9:34:48', 19.6: '9:35:16' };
  for (const [min, want] of Object.entries(sheet)) assert.equal(clock(startSeconds(Math.round(min * 60))), want, `${min} min`);
  assert.equal(slowest5k([1500, 3300], true), 3300);
  assert.equal(slowest5k([1500, 2700], true), 3000);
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
  const a = { first: '=Test', last: 'Runner', email: 'a@example.com', role: 'Runner', plans: 'Coffee/Food', fiveK: 1800 };

  const ok = await call('POST', '/api/enter', a);
  assert.equal(JSON.parse(ok.text).start, '9:23:12');
  assert.equal((await call('POST', '/api/enter', { ...a, first: '=TEST' })).status, 409);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'B', fiveK: 60 })).status, 400);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'Vol', role: 'Volunteer', fiveK: null })).status, 200);

  const pub = await call('GET', '/api/state');
  assert.ok(!pub.text.includes('example.com') && !pub.text.includes('Runner","last') && pub.text.includes('=Test R.'));

  for (const [m, p] of [['GET', ''], ['GET', '/entries.csv'], ['POST', '/entries'], ['PUT', '/entries/1'], ['POST', '/settings']]) {
    assert.equal((await call(m, '/api/organiser' + p)).status, 401, m + p);
  }
  assert.equal((await call('POST', '/api/login', { password: 'no' })).status, 401);
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];

  assert.equal((await call('PUT', '/api/organiser/entries/1', { ...a, fiveK: 1500 })).status, 200);
  assert.match((await call('GET', '/api/organiser')).text, /9:29:00/);
  assert.match((await call('GET', '/api/organiser/entries.csv')).text, /"'=Test"/);
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, mapUrl: 'javascript:alert(1)' })).status, 400);
  // The slowest entrant sets everyone's time; closing entries makes it final.
  const starts = async () => JSON.parse((await call('GET', '/api/state')).text).starters.map((s) => s.start);
  await call('POST', '/api/organiser/entries', { ...a, first: 'Slow', fiveK: 3300 });
  assert.deepEqual(await starts(), ['9:00:00', '9:34:48']);
  await call('PUT', '/api/organiser/entries/3', { ...a, first: 'Slow', fiveK: 2700 });
  assert.deepEqual(await starts(), ['9:05:48', '9:29:00']);
  await call('POST', '/api/organiser/settings', { open: false });
  assert.deepEqual(await starts(), ['9:00:00', '9:23:12']);
  await call('POST', '/api/organiser/settings', { open: true });
  await call('PUT', '/api/organiser/entries/3', { ...a, first: 'Slow', fiveK: 2700, withdrawn: true });
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, facebookUrl: 'https://evil.example/' })).status, 400);
  assert.equal((await call('POST', '/api/organiser/settings', { open: true, chatUrl: 'https://evil.example/' })).status, 400);
  assert.equal((await call('PUT', '/api/organiser/entries/1', { ...a, withdrawn: true })).status, 200);
  assert.equal(JSON.parse((await call('GET', '/api/state')).text).starters.length, 0);
  assert.equal((await call('POST', '/api/organiser/settings', { open: false, meeting: 'X' })).status, 200);
  assert.equal((await call('POST', '/api/enter', { ...a, first: 'Late' })).status, 403);
  for (const p of ['/', '/tuesday-run', '/pelican-trot', '/enter', '/start-list']) {
    const page = await call('GET', p);
    assert.equal(page.status, 200, p);
    assert.ok(!page.text.includes('{{'), p);
    for (const [, href] of page.text.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.equal((await call('GET', href)).status, 200, `${p} links to ${href}`);
  }
  assert.equal((await call('GET', '/../server.js')).status, 404);
});
