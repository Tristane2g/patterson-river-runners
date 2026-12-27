// Shared by the server and the browser so both always agree.
// Taken from the "Handicap Times" sheet used in January 2026:
//   projected 5.8km time = 5km time x 1.16
//   start = 9:00 + (slowest entrant's projected time - your projected time)
// In 2026 the slowest entrant was a 50:00 runner, so everyone was due in at 9:58.
// The slowest entry sets everybody's time, so times are estimates until entries close.
// While entries are open we allow for someone taking 55 minutes for the 5.8km lap, which is 47:25 for 5km.
export const RACE = {
  startSeconds: 9 * 3600,
  assumedSlowest: 47 * 60 + 25,
  ratio: 5.8 / 5,
  gap: 20, // seconds: starts are rounded to this, so groups never leave closer together
  min5k: 12 * 60,
  max5k: 90 * 60,
};

// Entries close half an hour before the first start. Melbourne is 11 hours ahead of UTC on race day.
export const CLOSES_AT = Date.parse('2027-01-03T08:30:00+11:00');
export const TROT_OVER = Date.parse('2027-01-04T00:00:00+11:00');

export function projectedSeconds(fiveK) {
  return Math.round(fiveK * RACE.ratio);
}

// times: every entrant's 5km time in seconds.
export function slowest5k(times, open) {
  if (!times.length) return RACE.assumedSlowest;
  return Math.max(...times, open ? RACE.assumedSlowest : 0);
}

export function startSeconds(fiveK, slowest = RACE.assumedSlowest) {
  return RACE.startSeconds + Math.max(0, Math.round((slowest - fiveK) * RACE.ratio / RACE.gap)) * RACE.gap;
}

export function finishSeconds(slowest) {
  return RACE.startSeconds + projectedSeconds(slowest);
}

export function clock(total) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function minSec(total) {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
