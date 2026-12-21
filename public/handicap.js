// Shared by the server and the browser so both always agree.
// Taken from the "Handicap Times" sheet used in January 2026:
//   projected 5.8km time = 5km time x 1.16
//   start = 9:00 + (58:00 - projected), so everyone is due in at 9:58.
export const RACE = {
  startSeconds: 9 * 3600,
  windowSeconds: 58 * 60, // a 50:00 5km runner's projected 5.8km time
  ratio: 5.8 / 5,
  min5k: 12 * 60,
  max5k: 90 * 60,
};

export function projectedSeconds(fiveK) {
  return Math.round(fiveK * RACE.ratio);
}

// Anyone slower than 50:00 starts with the first group: nobody starts before 9:00.
export function startSeconds(fiveK) {
  return RACE.startSeconds + Math.max(0, Math.round(RACE.windowSeconds - fiveK * RACE.ratio));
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
