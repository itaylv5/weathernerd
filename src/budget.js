// Counts estimated Open-Meteo calls so the app stays inside the free allowance (600/min, 10,000/day).
export function makeBudget(store, now = () => Date.now()) {
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const log = () => store.get('calls', []).filter(c => now() - c[0] < 60000 && c[0] <= now());
  return {
    today() { const b = store.get('budget', {}); return b.d === day() ? b.n : 0; },
    spend(n) { store.set('budget', { d: day(), n: this.today() + n }); store.set('calls', [...log(), [now(), n]]); },
    // ms to wait before n more calls fit under the per-minute cap
    wait(n, cap = 390) { const l = log(); let used = l.reduce((s, c) => s + c[1], 0); if (used + n <= cap) return 0; for (const c of l) { used -= c[1]; if (used + n <= cap) return c[0] + 60500 - now(); } return 60500; }
  };
}
// How long to back off after a failure
export function retryDelay(err, tries) {
  const m = err?.message || '';
  if (/daily/i.test(m)) return 36e5;
  if (/hourly/i.test(m)) return 15 * 6e4;
  if (err?.status === 429 || /minut/i.test(m)) return 65000;
  return Math.min(10 * 6e4, 15000 * 2 ** Math.min(tries, 6));
}
