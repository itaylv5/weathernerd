// Replaces coarse stretches of the Natural Earth borders with accurate ones (assets/borders-fix.json): the line between
// Israel and the West Bank, with all of Jerusalem inside Israel as the owner asked, and the Jordan River below it.
import FIX from '../assets/borders-fix.json' with { type: 'json' };

const at = (l, p) => l.findIndex(q => Math.abs(q[0] - p[0]) < 5e-4 && Math.abs(q[1] - p[1]) < 5e-4);
export function redraw(lines, fixes = FIX) {
  return lines.map(l => {
    for (const { path, via } of fixes) {
      let a = at(l, path[0]), b = at(l, path.at(-1)), v = at(l, via); if (a < 0 || b < 0 || v < 0) continue;
      if (v < Math.min(a, b) || v > Math.max(a, b)) { // a closed ring that starts inside this stretch: turn it
        const r = l.slice(0, -1), k = (Math.min(a, b) + 1) % r.length, t = [...r.slice(k), ...r.slice(0, k)]; l = [...t, t[0]]; a = at(l, path[0]); b = at(l, path.at(-1));
        if ((v = at(l, via)) < Math.min(a, b) || v > Math.max(a, b)) continue;
      }
      l = a < b ? [...l.slice(0, a), ...path, ...l.slice(b + 1)] : [...l.slice(0, b), ...[...path].reverse(), ...l.slice(a + 1)];
    }
    return l;
  });
}
