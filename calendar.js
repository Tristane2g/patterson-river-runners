// The Tuesday run is 6:00am Melbourne time, whatever clock the server keeps.
const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Melbourne', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
}).formatToParts(d).map((p) => [p.type, Number(p.value)]));

// The next Tuesday run. It rolls over to the following week at 7am, an hour after the start.
export function nextRun(now = new Date()) {
  const p = parts(now);
  const today = new Date(Date.UTC(p.year, p.month - 1, p.day));
  let days = (2 - today.getUTCDay() + 7) % 7;
  if (days === 0 && p.hour >= 7) days = 7;
  const day = new Date(today.getTime() + days * 86_400_000);
  const wall = day.getTime() + 6 * 3_600_000;
  const q = parts(new Date(wall - 10 * 3_600_000));
  const offset = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - (wall - 10 * 3_600_000);
  return { date: day.toISOString().slice(0, 10), startsAt: wall - offset };
}

const text = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
// Lines over 75 bytes must be folded.
const fold = (line) => {
  let out = '', n = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (n + size > 73) { out += '\r\n '; n = 1; }
    out += ch; n += size;
  }
  return out;
};
const ics = (uid, name, start, extra, place) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Patterson River Runners//EN', 'CALSCALE:GREGORIAN',
  'BEGIN:VTIMEZONE', 'TZID:Australia/Melbourne',
  'BEGIN:STANDARD', 'DTSTART:20080406T030000', 'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU', 'TZOFFSETFROM:+1100', 'TZOFFSETTO:+1000', 'TZNAME:AEST', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:20081005T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU', 'TZOFFSETFROM:+1000', 'TZOFFSETTO:+1100', 'TZNAME:AEDT', 'END:DAYLIGHT',
  'END:VTIMEZONE',
  'BEGIN:VEVENT', `UID:${uid}@patterson-river-runners`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`,
  `DTSTART;TZID=Australia/Melbourne:${start}`, 'DURATION:PT1H', ...extra, `SUMMARY:${text(name)}`, `LOCATION:${text(place)}`,
  'END:VEVENT', 'END:VCALENDAR', '',
].map(fold).join('\r\n');

export const tuesdayIcs = (place) => ics('tuesday-run', 'Patterson River Runners', `${nextRun().date.replaceAll('-', '')}T060000`, ['RRULE:FREQ=WEEKLY;BYDAY=TU'], place);
export const trotIcs = (place) => ics('pelican-trot-2027', 'Pelican Trot', '20270103T090000', [`DESCRIPTION:${text('Be there by 8:45am, even if your own start is later. Entries close at 8:30am. Coffee and breakfast after, or a swim if it’s hot, so bring your bathers.')}`], place);
