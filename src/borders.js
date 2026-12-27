// The owner's edit to the Natural Earth borders: Israel includes Jerusalem, following (approximately) the
// municipal boundary as Israel defines it. Replaces the coarse stretch that runs west of the city. [lon, lat], north to south.
export const JERUSALEM = [[35.127, 31.816], [35.165, 31.806], [35.186, 31.812], [35.190, 31.828], [35.207, 31.833], [35.209, 31.860], [35.205, 31.872], [35.215, 31.882], [35.226, 31.880], [35.226, 31.855], [35.232, 31.843], [35.246, 31.845], [35.256, 31.830], [35.250, 31.812], [35.254, 31.800], [35.257, 31.785], [35.250, 31.770], [35.262, 31.752], [35.250, 31.735], [35.246, 31.718], [35.226, 31.715], [35.205, 31.722], [35.185, 31.726], [35.153, 31.735]];
const near = (a, b) => Math.abs(a[0] - b[0]) < .004 && Math.abs(a[1] - b[1]) < .004;

// Takes border lines (arrays of [lon, lat]) and returns them with that stretch redrawn, whichever way a line runs.
export function redraw(lines, path = JERUSALEM) {
  return lines.map(l => {
    const a = l.findIndex(p => near(p, path[0])), b = l.findIndex(p => near(p, path.at(-1)));
    if (a < 0 || b < 0) return l;
    return a < b ? [...l.slice(0, a), ...path, ...l.slice(b + 1)] : [...l.slice(0, b), ...[...path].reverse(), ...l.slice(a + 1)];
  });
}
