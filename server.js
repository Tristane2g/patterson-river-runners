import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLine } from './line.js';
import { nextRun, trotIcs, tuesdayIcs } from './calendar.js';
import { RACE, slowest5k, projectedSeconds, startSeconds, clock, minSec, CLOSES_AT, TROT_OVER } from './public/handicap.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ROLES = ['Runner', 'Walker', 'Volunteer'];
const PLANS = ['', 'Coffee/Food', 'Heading off'];
const SESSION_MS = 12 * 3600 * 1000;

const STATIC = {
  '/organiser': ['organiser.html', 'text/html; charset=utf-8'],
  '/finish-line': ['finish-line.html', 'text/html; charset=utf-8'],
  '/start-clock': ['start-clock.html', 'text/html; charset=utf-8'],
  '/finish-cards': ['finish-cards.html', 'text/html; charset=utf-8'],
  ...Object.fromEntries(['finish-line', 'start-clock', 'card', 'racetime', 'finish-cards', 'qrcode'].map((n) => [`/${n}.js`, [`${n}.js`, 'text/javascript; charset=utf-8']])),
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/site.js': ['site.js', 'text/javascript; charset=utf-8'],
  '/organiser.js': ['organiser.js', 'text/javascript; charset=utf-8'],
  '/handicap.js': ['handicap.js', 'text/javascript; charset=utf-8'],
  '/archivo.woff2': ['archivo.woff2', 'font/woff2'],
  ...Object.fromEntries(['group', 'medals', 'river', 'singlets', 'early', 'shirts', 'path', 'coffee', 'big-pelican', 'waiting'].map((n) => [`/photo-${n}.jpg`, [`photo-${n}.jpg`, 'image/jpeg']])),
  '/runners-logo.png': ['runners-logo.png', 'image/png'],
  '/pin.svg': ['pin.svg', 'image/svg+xml'],
  '/pelican-icon.png': ['pelican-icon.png', 'image/png'],
  '/river-pelican.jpg': ['river-pelican.jpg', 'image/jpeg'],
  '/share-river.jpg': ['share-river.jpg', 'image/jpeg'],
};
const pack = (type, body) => ({
  type, body,
  etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"`,
  gzip: /^text\//.test(type) ? gzipSync(body) : null,
  cache: type === 'font/woff2' ? 'public, max-age=31536000' : type.startsWith('image/') ? 'public, max-age=86400' : 'no-cache',
});
// Link previews need a full address. Railway sets its variable to the custom domain once there is one.
const SITE = process.env.SITE_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '');

const LAYOUT = readFileSync(path.join(ROOT, 'pages/layout.html'), 'utf8');
const PAGES = Object.fromEntries([
  ['/', 'home', 'Patterson River Runners', 'A group of friends who run and walk a 5.8km lap around Patterson River every Tuesday at 6am. It’s free. Meet at the boat ramp by the Parks Victoria building.'],
  ['/tuesday-run', 'tuesday-run', 'Tuesday run | Patterson River Runners', 'A free 5.8km lap around the river every Tuesday at 6am. Meet at the boat ramp by the Parks Victoria building.'],
  ['/pelican-trot', 'pelican-trot', 'Pelican Trot 2027 | Patterson River Runners', 'The Pelican Trot is a free, casual 5.8km handicap run with friends on Sunday 3 January 2027 at 9am. See how the start times work.'],
  ['/enter', 'enter', 'Put your name down | Pelican Trot', 'Put your name down for the Pelican Trot and get your estimated start time from your 5km time.'],
  ['/results', 'results', 'Pelican Trot results | Patterson River Runners', 'Results from the Pelican Trot on Sunday 3 January 2027.'],
  ['/card', 'card', 'Your finish | Pelican Trot', 'Scan your finish card and pick your name.'],
  ['/start-list', 'start-list', 'Pelican Trot start list | Patterson River Runners', 'Who is running the Pelican Trot on Sunday 3 January 2027, and when they start.'],
].map(([url, file, title, description]) => [url, LAYOUT
  .replaceAll('{{title}}', title)
  .replaceAll('{{description}}', description)
  .replaceAll('{{site}}', SITE)
  .replace('{{path}}', url)
  .replace(`<a href="${url}">`, `<a href="${url}" aria-current="page">`)
  .replace('{{body}}', () => readFileSync(path.join(ROOT, `pages/${file}.html`), 'utf8'))]));
const FILES = Object.fromEntries([
  ...Object.entries(STATIC).map(([url, [file, type]]) => [url, pack(type, readFileSync(path.join(ROOT, 'public', file)))]),
  ...Object.entries(PAGES).map(([url, html]) => [url, pack('text/html; charset=utf-8', Buffer.from(html))]),
]);

class Bad extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const tidy = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

const shortName = (e) => `${e.first} ${[...e.last][0].toUpperCase()}.`;

export function parseEntry(b) {
  const first = tidy(b.first, 40);
  const last = tidy(b.last, 40);
  if (!first) throw new Bad('Enter a first name.');
  if (!last) throw new Bad('Enter a surname.');
  const email = tidy(b.email, 120);
  const role = b.role;
  const plans = b.plans ?? '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Bad('That email address looks incomplete.');
  if (!ROLES.includes(role)) throw new Bad('Choose running, walking or helping out.');
  if (!PLANS.includes(plans)) throw new Bad('Choose one of the after-run options.');
  let fiveK = null;
  if (role !== 'Volunteer') {
    fiveK = Number(b.fiveK);
    if (!Number.isInteger(fiveK) || fiveK < RACE.min5k || fiveK > RACE.max5k) {
      throw new Bad(`Enter a 5km time between ${minSec(RACE.min5k)} and ${minSec(RACE.max5k)}.`);
    }
  }
  return { first, last, email, role, plans, fiveK };
}

// A finish is either the time of day (9:57:12) or a stopwatch started at 9:00 (57:12 or 1:02:12).
export function parseFinish(v) {
  const s = tidy(v, 12);
  if (!s) return null;
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)$/.exec(s);
  if (!m || (m[1] && Number(m[2]) > 59)) throw new Bad(`“${s}” isn’t a finish time. Use the time of day, like 9:57:12, or a stopwatch from 9:00, like 57:12.`);
  const h = Number(m[1] ?? 0);
  return h * 3600 + Number(m[2]) * 60 + Number(m[3]) + (h >= 9 ? 0 : RACE.startSeconds);
}

// Text starting with = + - @ would run as a formula when opened in a spreadsheet.
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
};

export function createApp({ dbPath, password, now = Date.now, home = process.env.SITE_URL }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created TEXT NOT NULL, first TEXT NOT NULL, last TEXT NOT NULL,
      email TEXT NOT NULL, role TEXT NOT NULL, plans TEXT NOT NULL,
      fiveK INTEGER, withdrawn INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  // Databases made before entrants could withdraw themselves have no token column.
  if (!db.prepare('PRAGMA table_info(entries)').all().some((c) => c.name === 'token')) db.exec('ALTER TABLE entries ADD COLUMN token TEXT');

  if (!db.prepare('PRAGMA table_info(entries)').all().some((c) => c.name === 'finish')) db.exec('ALTER TABLE entries ADD COLUMN finish INTEGER');

  const defaults = { open: '1', meeting: 'Patterson River boat ramp, by the Parks Victoria building on the Dandenong Creek Trail, Carrum', notice: '', contactEmail: '', results: '0',
    mapUrl: 'https://maps.app.goo.gl/GAeE5vbRK8iRxJdQA',
    facebookUrl: 'https://www.facebook.com/share/1DXVBVBNUV/', chatUrl: 'https://m.me/ch/AbZEMJz97XbC20dW/' };
  const settings = () => {
    const out = { ...defaults };
    for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
    return out;
  };
  // Organisers can close entries early; otherwise they close by themselves on race day.
  const isOpen = () => settings().open === '1' && now() < CLOSES_AT;
  const setSetting = (k, v) =>
    db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);

  const slowest = () => slowest5k(
    db.prepare('SELECT fiveK FROM entries WHERE withdrawn = 0 AND fiveK IS NOT NULL').all().map((r) => r.fiveK),
    isOpen(),
  );
  const withStart = (e, slow) => ({
    ...e,
    start: e.fiveK == null ? null : clock(startSeconds(e.fiveK, slow)),
    projected: e.fiveK == null ? null : minSec(projectedSeconds(e.fiveK)),
  });
  // Slowest first is start order; volunteers go last.
  const allEntries = () => {
    const slow = slowest();
    return db.prepare('SELECT * FROM entries ORDER BY withdrawn, fiveK IS NULL, fiveK DESC, first, last').all().map(({ token, ...e }) => withStart(e, slow));
  };

  const assertNew = (e, exceptId = 0) => {
    const key = (x) => `${x.first} ${x.last}`.toLowerCase();
    const clash = db.prepare('SELECT id, first, last FROM entries WHERE withdrawn = 0').all()
      .some((r) => r.id !== exceptId && key(r) === key(e));
    if (clash) throw new Bad(`${e.first} ${e.last} is already on the list. To change a time, withdraw it on the device you used and put your name down again, or ask one of us. If you share a name, add your middle initial.`, 409);
  };
  const insert = (e) => {
    assertNew(e);
    const token = randomBytes(16).toString('hex');
    db.prepare('INSERT INTO entries (created, first, last, email, role, plans, fiveK, token) VALUES (?,?,?,?,?,?,?,?)')
      .run(new Date().toISOString(), e.first, e.last, e.email, e.role, e.plans, e.fiveK, token);
    return token;
  };

  const sessions = new Map();
  const signedIn = (req) => {
    const token = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
    const until = token && sessions.get(token);
    if (until && until < Date.now()) sessions.delete(token);
    return until > Date.now() ? token : null;
  };

  const hits = new Map();
  const limit = (req, name, max, ms) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const key = `${name}:${req.headers['x-real-ip'] ?? req.socket.remoteAddress}`;
    let h = hits.get(key);
    if (!h || h.until < now) hits.set(key, (h = { n: 0, until: now + ms }));
    if (++h.n > max) throw new Bad('Too many tries. Wait a few minutes and try again.', 429);
  };

  const readJson = async (req) => {
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new Bad('Expected JSON.', 415);
    let size = 0;
    const parts = [];
    for await (const c of req) {
      if ((size += c.length) > 10_000) throw new Bad('Too much data.', 413);
      parts.push(c);
    }
    try {
      const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch { /* handled below */ }
    throw new Bad('Could not read that.');
  };

  const line = createLine({ db, now, Bad, entries: allEntries, slowest, shortName });
  const results = () => {
    const slow = slowest();
    return line.finishers(1).map(({ place, who, finish }) => ({
      place, name: who?.name ?? null, role: who?.role ?? null, finish: clock(finish), time: who ? minSec(finish - startSeconds(who.fiveK, slow)) : null,
    }));
  };
  const entryIds = (tokens) => (Array.isArray(tokens) ? tokens.slice(0, 20) : [])
    .flatMap((t) => (typeof t === 'string' ? db.prepare('SELECT id FROM entries WHERE token = ?').all(t).map((e) => e.id) : []));

  const publicState = () => {
    const s = settings();
    const active = allEntries().filter((e) => !e.withdrawn);
    return {
      now: now(), open: isOpen(), over: now() >= TROT_OVER, results: s.results === '1' || line.live() ? results() : null, contactEmail: s.contactEmail, slowest: slowest(), meeting: s.meeting, mapUrl: s.mapUrl, facebookUrl: s.facebookUrl, chatUrl: s.chatUrl,
      notice: s.notice, tuesday: nextRun(),
      volunteers: active.filter((e) => e.role === 'Volunteer').length,
      starters: active.filter((e) => e.fiveK != null)
        .map((e) => ({ name: shortName(e), role: e.role, start: e.start })),
    };
  };

  async function api(req, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/state') return publicState();

    if (route === 'POST /api/enter') {
      limit(req, 'enter', 400, 10 * 60_000);
      const body = await readJson(req);
      if (body.website) throw new Bad('Could not accept that entry.'); // hidden field only bots fill in
      if (!isOpen()) throw new Bad('Names are closed.', 403);
      if (body.agree !== true) throw new Bad('Tick the box to say you’re responsible for yourself.');
      const e = parseEntry(body);
      const token = insert(e);
      return { first: e.first, role: e.role, start: withStart(e, slowest()).start, token };
    }

    // The token from entering stays on that person's device and only opens their own entry.
    if (route === 'POST /api/mine') {
      limit(req, 'mine', 5000, 10 * 60_000);
      const { tokens } = await readJson(req);
      if (!Array.isArray(tokens)) throw new Bad('Could not read that.');
      const slow = slowest();
      const find = (sql, ...args) => tokens.slice(0, 20).flatMap((t) => (typeof t === 'string' ? db.prepare(sql).all(t, ...args).map((e) => ({ token: t, ...e })) : []));
      return {
        trot: find('SELECT first, last, role, fiveK FROM entries WHERE token = ? AND withdrawn = 0')
          .map((e) => ({ token: e.token, name: shortName(e), role: e.role, start: withStart(e, slow).start })),
      };
    }
    if (route === 'POST /api/withdraw') {
      limit(req, 'withdraw', 100, 10 * 60_000);
      const { token } = await readJson(req);
      if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) throw new Bad('Entry not found.', 404);
      if (!db.prepare('SELECT 1 FROM entries WHERE token = ? AND withdrawn = 0').get(token)) throw new Bad('Entry not found.', 404);
      // Withdrawing can move everyone's time, so after entries close it goes through an organiser.
      if (!isOpen()) throw new Bad('Start times are final. Tell one of us if you can’t make it.', 403);
      db.prepare('UPDATE entries SET withdrawn = 1 WHERE token = ?').run(token);
      return { ok: true };
    }

    if (route === 'POST /api/card' || route === 'POST /api/card/claim') {
      limit(req, 'card', 5000, 10 * 60_000);
      const b = await readJson(req);
      const mine = entryIds(b.tokens);
      return route === 'POST /api/card' ? line.look(b.card, mine) : line.claim(b.card, b.id, mine);
    }

    if (route === 'POST /api/login') {
      limit(req, 'login', 10, 15 * 60_000);
      const body = await readJson(req);
      if (!password) throw new Bad('No organiser password has been set on the server.', 503);
      if (!same(body.password ?? '', password)) throw new Bad('That password is not right.', 401);
      const token = randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + SESSION_MS);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return { ok: true, _cookie: `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}` };
    }

    if (!url.pathname.startsWith('/api/organiser')) throw new Bad('Not found.', 404);
    const token = signedIn(req);
    if (!token) throw new Bad('Sign in first.', 401);

    if (route === 'GET /api/organiser') {
      const tapped = new Map(line.finishers(1).filter((f) => f.who).map((f) => [f.who.id, clock(f.finish)]));
      return { settings: settings(), open: isOpen(), live: line.live(), entries: allEntries().map((e) => ({ ...e, tapped: tapped.get(e.id) ?? null })) };
    }
    if (route === 'GET /api/organiser/line') return line.state();
    if (route === 'GET /api/organiser/cards') return { codes: line.codes() };
    if (route === 'POST /api/organiser/line') { line.apply((await readJson(req)).ops); return line.state(); }
    if (route === 'POST /api/organiser/line/name') { const b = await readJson(req); line.assign(b.card, b.id); return line.state(); }
    if (route === 'POST /api/organiser/line/clear') { line.clearPractice(); return line.state(); }
    if (route === 'POST /api/organiser/logout') { sessions.delete(token); return { ok: true, _cookie: 'sid=; Path=/; Max-Age=0' }; }
    if (route === 'POST /api/organiser/entries') { insert(parseEntry(await readJson(req))); return { ok: true }; }
    if (route === 'POST /api/organiser/settings') {
      const b = await readJson(req);
      const mapUrl = tidy(b.mapUrl, 500);
      if (mapUrl && !/^https:\/\//.test(mapUrl)) throw new Bad('The map link must start with https://');
      const facebookUrl = tidy(b.facebookUrl, 500);
      if (facebookUrl && !/^https:\/\/([a-z]+\.)?(facebook\.com|fb\.com|fb\.me)\//i.test(facebookUrl)) throw new Bad('The Facebook link must start with https://www.facebook.com/');
      const chatUrl = tidy(b.chatUrl, 500);
      if (chatUrl && !/^https:\/\/(m\.me|(www\.)?messenger\.com)\//i.test(chatUrl)) throw new Bad('The group chat link must start with https://m.me/');
      const contactEmail = tidy(b.contactEmail, 120);
      if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw new Bad('That contact email looks incomplete.');
      setSetting('contactEmail', contactEmail);
      setSetting('facebookUrl', facebookUrl);
      setSetting('chatUrl', chatUrl);
      setSetting('notice', tidy(b.notice, 200));
      setSetting('open', b.open ? '1' : '0');
      setSetting('meeting', tidy(b.meeting, 200));
      setSetting('mapUrl', mapUrl);
      return { ok: true };
    }
    if (route === 'POST /api/organiser/results') {
      const b = await readJson(req);
      if (isOpen()) throw new Bad('Close entries first, so start times are final.');
      const slow = slowest();
      const finishes = b.finishes && typeof b.finishes === 'object' ? b.finishes : {};
      const rows = Object.entries(finishes).map(([id, v]) => {
        const e = db.prepare('SELECT * FROM entries WHERE id = ? AND fiveK IS NOT NULL').get(Number(id));
        if (!e) throw new Bad('Entry not found.', 404);
        let finish;
        try { finish = parseFinish(v); } catch (err) { throw new Bad(`${e.first} ${e.last}: ${err.message}`); }
        // Nobody runs 5.8km in ten minutes, so this is a typing slip.
        if (finish != null && finish - startSeconds(e.fiveK, slow) < 600) throw new Bad(`${e.first} ${e.last} can’t have finished at ${clock(finish)}. They started at ${clock(startSeconds(e.fiveK, slow))}.`);
        return [finish, e.id];
      });
      for (const r of rows) db.prepare('UPDATE entries SET finish = ? WHERE id = ?').run(...r);
      setSetting('results', b.publish ? '1' : '0');
      return { ok: true };
    }
    const m = /^PUT \/api\/organiser\/entries\/(\d+)$/.exec(route);
    if (m) {
      const id = Number(m[1]);
      const b = await readJson(req);
      const e = parseEntry(b);
      if (!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(id)) throw new Bad('Entry not found.', 404);
      if (!b.withdrawn) assertNew(e, id);
      db.prepare('UPDATE entries SET first=?, last=?, email=?, role=?, plans=?, fiveK=?, withdrawn=? WHERE id=?')
        .run(e.first, e.last, e.email, e.role, e.plans, e.fiveK, b.withdrawn ? 1 : 0, id);
      return { ok: true };
    }
    if (route === 'GET /api/organiser/entries.csv') {
      const head = [isOpen() ? 'Estimated start' : 'Final start', 'First name', 'Surname', 'Taking part as', '5km time', 'Projected 5.8km', 'Email', 'After the run', 'Withdrawn', 'Entered', 'Finished'];
      const tapped = new Map(line.finishers(1).filter((f) => f.who).map((f) => [f.who.id, clock(f.finish)]));
      const rows = allEntries().map((e) => [e.start, e.first, e.last, e.role, e.fiveK == null ? '' : minSec(e.fiveK), e.projected, e.email, e.plans, e.withdrawn ? 'Yes' : '', e.created, tapped.get(e.id) ?? (e.finish == null ? '' : clock(e.finish))]);
      return { _csv: '\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') };
    }
    throw new Bad('Not found.', 404);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send = (status, type, body, headers = {}) => { res.writeHead(status, { 'Content-Type': type, ...headers }); res.end(req.method === 'HEAD' ? undefined : body); };
    try {
      const url = new URL(req.url, 'http://local');
      if (url.pathname === '/health') return send(200, 'text/plain', 'ok');
      if (url.pathname.startsWith('/api/')) {
        const { _cookie, _csv, ...out } = await api(req, url);
        const headers = { 'Cache-Control': 'no-store', ...(_cookie && { 'Set-Cookie': _cookie }) };
        if (_csv) return send(200, 'text/csv; charset=utf-8', _csv, { ...headers, 'Content-Disposition': 'attachment; filename="pelican-trot-entries.csv"' });
        return send(200, 'application/json', JSON.stringify(out), headers);
      }
      const get = ['GET', 'HEAD'].includes(req.method);
      const ics = { '/tuesday.ics': tuesdayIcs, '/pelican-trot.ics': trotIcs };
      if (get && Object.hasOwn(ics, url.pathname)) {
        return send(200, 'text/calendar; charset=utf-8', ics[url.pathname](settings().meeting), { 'Cache-Control': 'no-cache' });
      }
      // Send www and the old Railway address to the main one, so entries saved on a phone stay in one place.
      const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toLowerCase();
      if (get && home && host !== new URL(home).host) {
        return send(302, 'text/plain; charset=utf-8', 'Moved', { Location: new URL(home).origin + (Object.hasOwn(FILES, url.pathname) ? url.pathname : '/') });
      }
      // Every finish card has its own address, and they all open the same page.
      const page = /^\/c\/[a-z0-9-]{1,12}$/.test(url.pathname) ? '/card' : url.pathname;
      const file = get && Object.hasOwn(FILES, page) && FILES[page];
      if (!file) return send(404, 'text/plain; charset=utf-8', 'Page not found');
      const headers = { 'Cache-Control': file.cache, ETag: file.etag, ...(file.gzip && { Vary: 'Accept-Encoding' }) };
      if (req.headers['if-none-match']?.includes(file.etag)) { res.writeHead(304, headers); return res.end(); }
      if (file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) return send(200, file.type, file.gzip, { ...headers, 'Content-Encoding': 'gzip' });
      send(200, file.type, file.body, headers);
    } catch (err) {
      if (!(err instanceof Bad)) console.error(err);
      send(err.status ?? 500, 'application/json', JSON.stringify({ error: err instanceof Bad ? err.message : 'Something went wrong. Try again.' }));
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.DATA_DIR ?? process.env.RAILWAY_VOLUME_MOUNT_PATH ?? path.join(ROOT, 'data');
  mkdirSync(dir, { recursive: true });
  const port = process.env.PORT ?? 3000;
  createApp({ dbPath: path.join(dir, 'trot.db'), password: process.env.ORGANISER_PASSWORD })
    .listen(port, () => console.log(`Pelican Trot on port ${port}, data in ${dir}`));
}
