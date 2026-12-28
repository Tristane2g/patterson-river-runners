// Shared by the server and the browser so both always agree.
// Taken from the "Handicap Times" sheet used in January 2026:
//   projected 5.8km time = 5km time x 1.16
//   start = 9:00 + (slowest entrant's projected time - your projected time)
// In 2026 the slowest entrant was a 50:00 runner, so everyone was due in at 9:58.
// The slowest entry sets everybody's time, up to a cap, so the fastest never wait too long.
// Anyone slower than the cap starts at 9:00 with the first group. Organisers can change the cap.
// While entries are open we assume someone is that slow, so estimates can only get earlier.
export const RACE = {
  startSeconds: 9 * 3600,
  capLap: 55, // minutes for the 5.8km lap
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
export function slowest5k(times, open, cap = capped5k()) {
  return open || !times.length ? cap : Math.min(cap, Math.max(...times));
}
export function capped5k(lapMinutes = RACE.capLap) {
  return Math.round(lapMinutes * 60 / RACE.ratio);
}

export function startSeconds(fiveK, slowest = capped5k()) {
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
