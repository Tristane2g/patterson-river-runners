// The shared race clock. Phones can be a few seconds out, so take the time from the server.
let offset = 0;
let best = Infinity;
export const now = () => Date.now() + offset;
export function sync(serverNow, sentAt, gotAt = Date.now()) {
  const trip = gotAt - sentAt;
  if (!Number.isFinite(serverNow) || trip < 0) return;
  const next = Math.round(serverNow + trip / 2 - gotAt);
  // Keep the quickest answer, unless the phone has since corrected its own clock and it's plainly wrong.
  const wrong = Math.abs(next - offset) > (trip + best) / 2 + 200;
  if (!wrong && trip > best * 1.5 + 50) return;
  best = trip;
  offset = next;
}
// Start from the last known clock when the page is reloaded without signal.
export const offsetNow = () => offset;
export const startFrom = (saved) => { if (Number.isFinite(saved) && best === Infinity) offset = saved; };
const format = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export const timeOfDay = (ms) => format.format(ms).replace(/^0(?=\d)/, '');
// Keep the screen on. Browsers drop this when the page is hidden, so ask again on return.
export function stayAwake() {
  const ask = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
  ask();
  document.addEventListener('visibilitychange', ask);
  document.addEventListener('click', ask, { once: true });
}
