// Ask the server. An error with a status came from the server; `lost` means we never got a proper answer.
export async function ask(method, path, body, ms = 15_000) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(path, { method, signal: stop.signal, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const out = await res.json();
    if (res.ok) return out;
    if (out.error) throw Object.assign(new Error(out.error), { status: res.status });
    throw new Error();
  } catch (e) {
    throw e.status ? e : Object.assign(new Error('No connection. Try again in a moment.'), { lost: true });
  } finally { clearTimeout(timer); }
}
// Phones that block storage still work, they just forget on refresh.
export const recall = (key, otherwise) => { try { return JSON.parse(localStorage.getItem(key)) ?? otherwise; } catch { return otherwise; } };
export const remember = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing */ } };
export const randomHex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
