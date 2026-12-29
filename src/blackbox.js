// Flight recorder. Every few seconds it notes what the app was doing; if the tab, browser or computer dies, the next start
// finds the unfinished note. No places, searches or personal details are recorded, and nothing is ever sent anywhere.
// `disk` is { put(id, record), del(id) }: the browser's database, because localStorage can lag seconds behind a crash.
export function makeBox(session, disk, now = () => Date.now()) {
  const id = Math.random().toString(36).slice(2), before = session.get(), me = { id, start: now(), last: now(), log: [], err: [], lost: 0 }; let ready = false, gone = false;
  const save = () => { if (!ready || gone) return; me.last = now(); disk.put(id, me); };
  session.set(id);
  return {
    me, save,
    // Look through what earlier sessions left behind. Unfinished means: this very tab was reloaded without a goodbye,
    // or a tab that was in front has been silent for long. A tab in the background may simply be asleep.
    recover(list, reloaded) {
      const dead = list.filter(b => b.id !== id && now() - b.last < 7 * 864e5 && !b.hidden && (b.id === before && reloaded || now() - b.last > 150000)).sort((a, b) => b.last - a.last);
      for (const b of list) if (dead.includes(b) || now() - b.last > 2 * 864e5) disk.del(b.id);
      ready = true; save(); return dead[0] || null;
    },
    note(what) { const s = Math.round((now() - me.start) / 1000), l = me.log.at(-1); if (l && l[1] === what) { l[2] = (l[2] || 1) + 1; l[0] = s; } else me.log.push([s, what]); if (me.log.length > 25) me.log.shift(); },
    error(m) { m = String(m).slice(0, 200); if (!me.err.includes(m) && me.err.length < 6) me.err.push(m); },
    bye() { gone = true; disk.del(id); session.set(''); },
    hide(h) { me.hidden = h; save(); },
    back() { gone = false; session.set(id); save(); }
  };
}
export function report(b, system) {
  if (!b) b = { start: 0, last: 0, log: [], err: [] };
  return ['weathernerd report', ...Object.entries({ ...system, ...b.info }).map(([k, v]) => `${k}: ${v}`), `ran for: ${Math.round((b.last - b.start) / 1000)} s`, `graphics resets: ${b.lost || 0}`, `errors: ${b.err.join(' | ') || 'none'}`, 'last actions (seconds: action):', ...b.log.map(l => `  ${l[0]}: ${l[1]}${l[2] ? ' x' + l[2] : ''}`)].join('\n');
}
