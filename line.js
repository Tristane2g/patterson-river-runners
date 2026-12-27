// The finish line: an organiser taps as each person crosses, hands out numbered cards in the same
// order, and each finisher scans their card and picks their name.
import { randomBytes, createHmac } from 'node:crypto';
import { CLOSES_AT, TROT_OVER, clock, startSeconds } from './public/handicap.js';

export const MAX_CARD = 300;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
// Made-up names so the cards can be tried out before the day, even with nobody on the list.
const PRETEND = ['Percy P.', 'Polly P.', 'Sandy G.', 'Gully S.', 'Bill D.', 'Marina R.'].map((name, i) => ({ id: -1 - i, name, start: 'pretend' }));

// Seconds since midnight in Melbourne, which is 11 hours ahead of UTC all summer.
export const secondsOfDay = (ms) => Math.floor(ms / 1000 + 11 * 3600) % 86400;

export function createLine({ db, now, Bad, entries, slowest, shortName }) {
  db.exec(`CREATE TABLE IF NOT EXISTS crossings (key TEXT PRIMARY KEY, at INTEGER NOT NULL, race INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cards (race INTEGER NOT NULL, card INTEGER NOT NULL, entry INTEGER NOT NULL, PRIMARY KEY (race, card), UNIQUE (race, entry));
    CREATE TABLE IF NOT EXISTS card_secret (value TEXT NOT NULL);`);
  if (!db.prepare('SELECT 1 FROM card_secret').get()) db.prepare('INSERT INTO card_secret VALUES (?)').run(randomBytes(32).toString('hex'));
  const secret = db.prepare('SELECT value FROM card_secret').get().value;

  // Everything before entries close is practice and never mixes with the real thing.
  const phase = () => (now() >= CLOSES_AT ? 1 : 0);

  const code = (n) => `${n}-${[...createHmac('sha256', secret).update(String(n)).digest().subarray(0, 5)].map((b) => LETTERS[b % LETTERS.length]).join('')}`;
  const cardNumber = (text) => {
    const n = Number(/^(\d{1,3})-/.exec(String(text))?.[1]);
    if (!n || n > MAX_CARD || code(n) !== text) throw new Bad('That card isn’t one of ours. Scan it again, or tell one of us your number.', 404);
    return n;
  };

  const crossings = (race) => db.prepare('SELECT key, at FROM crossings WHERE race = ? ORDER BY at, rowid').all(race)
    .map((c, i) => ({ ...c, card: i + 1, finish: secondsOfDay(c.at) }));
  const claims = (race) => new Map(db.prepare('SELECT card, entry FROM cards WHERE race = ?').all(race).map((r) => [r.card, r.entry]));
  const people = (race) => [
    ...entries().filter((e) => !e.withdrawn && e.fiveK != null).map((e) => ({ id: e.id, name: shortName(e), start: e.start, fiveK: e.fiveK, role: e.role, typed: e.finish }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    ...(race ? [] : PRETEND),
  ];
  const unclaimed = (race) => {
    const used = new Set(claims(race).values());
    return people(race).filter((p) => !used.has(p.id)).map(({ id, name, start }) => ({ id, name, start }));
  };

  // Every finisher in order. A time typed in by an organiser beats the tapped one.
  function finishers(race) {
    const byId = new Map(people(race).map((p) => [p.id, p]));
    const claimed = claims(race);
    const list = crossings(race).map((c) => {
      const who = byId.get(claimed.get(c.card));
      if (who) byId.delete(who.id);
      return { card: c.card, who, finish: who?.typed ?? c.finish };
    });
    if (race) for (const who of byId.values()) if (who.typed != null) list.push({ card: null, who, finish: who.typed });
    list.sort((a, b) => a.finish - b.finish || (a.card ?? 0) - (b.card ?? 0));
    return list.map((f, i) => ({ ...f, place: (f.card == null ? list.findIndex((x) => x.finish === f.finish) : i) + 1 }));
  }

  function claim(race, card, id, force) {
    if (id == null) return void db.prepare('DELETE FROM cards WHERE race = ? AND card = ?').run(race, card);
    const who = people(race).find((p) => p.id === id);
    if (!who) throw new Bad('That name isn’t on the list. Tell one of us.', 404);
    const other = [...claims(race)].find(([c, e]) => e === id && c !== card)?.[0];
    if (other && !force) throw new Bad(`${who.name} is already on card ${other}. If that’s wrong, tell one of us.`, 409);
    const crossed = crossings(race)[card - 1];
    // Nobody runs 5.8km in ten minutes, so this is the wrong name.
    if (race && crossed && crossed.finish - startSeconds(who.fiveK, slowest()) < 600) throw new Bad(`${who.name} started at ${who.start}, so that can’t be right. Pick again, or tell one of us.`);
    if (other) db.prepare('DELETE FROM cards WHERE race = ? AND card = ?').run(race, other);
    db.prepare('INSERT INTO cards VALUES (?, ?, ?) ON CONFLICT(race, card) DO UPDATE SET entry = excluded.entry').run(race, card, id);
  }

  function look(card, race, mine) {
    const names = unclaimed(race);
    const id = claims(race).get(card);
    const who = people(race).find((p) => p.id === id);
    const f = finishers(race).find((x) => x.card === card);
    return { card, practice: !race, place: f?.place ?? card, finish: f ? clock(f.finish) : null, name: who?.name ?? null, names: who ? [] : names, you: who ? null : names.find((n) => mine.includes(n.id)) ?? null };
  }

  return {
    finishers,
    // Results go up by themselves once the first card has both a time and a name.
    live: () => finishers(1).some((f) => f.card != null && f.who),
    look: (text, mine) => look(cardNumber(text), phase(), mine),
    claim(text, id, mine) {
      const card = cardNumber(text);
      if (now() >= TROT_OVER) throw new Bad('The results are final now. Tell one of us if something’s wrong.', 403);
      claim(phase(), card, id == null ? null : Number(id));
      return look(card, phase(), mine);
    },
    state() {
      const race = phase();
      const claimed = claims(race);
      const names = new Map(people(race).map((p) => [p.id, p.name]));
      const rows = crossings(race).map(({ key, at, card, finish }) => ({ key, at, card, finish: clock(finish), id: claimed.get(card) ?? null, name: names.get(claimed.get(card)) ?? null }));
      return { now: now(), practice: !race, rows, names: unclaimed(race), early: [...claimed].filter(([c]) => c > rows.length).map(([card, id]) => ({ card, name: names.get(id) ?? '' })) };
    },
    // Taps can arrive late or twice when the signal is patchy, so each carries its own key and time.
    apply(ops) {
      if (!Array.isArray(ops)) throw new Bad('Could not read that.');
      for (const o of ops.slice(0, 100)) {
        if (typeof o?.key !== 'string' || !/^[a-z0-9]{8,40}$/.test(o.key)) continue;
        if (o.op === 'del') db.prepare('DELETE FROM crossings WHERE key = ?').run(o.key);
        else if (o.op === 'add' && Number.isInteger(o.at) && Math.abs(now() - o.at) < 12 * 3600_000) {
          db.prepare('INSERT OR IGNORE INTO crossings VALUES (?, ?, ?)').run(o.key, o.at, o.at >= CLOSES_AT ? 1 : 0);
        }
      }
    },
    assign(card, id) {
      if (!Number.isInteger(card) || card < 1 || card > MAX_CARD) throw new Bad('Card not found.', 404);
      claim(phase(), card, id == null ? null : Number(id), true);
    },
    clearPractice() { db.exec('DELETE FROM crossings WHERE race = 0; DELETE FROM cards WHERE race = 0'); },
    codes: () => Array.from({ length: MAX_CARD }, (_, i) => code(i + 1)),
  };
}
