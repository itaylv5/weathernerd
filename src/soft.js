// A globe drawn by the processor alone, for computers whose graphics chip or driver keeps failing. Plain arithmetic into
// a pixel buffer: no WebGL, no shaders. One ray per pixel, then the ground, night, weather colours and radar on top.
const G = 1.0003, PI = Math.PI;
export function raster(o) {
  const { buf, w, h, c: [cx, cy, cz], d0, dx, dy, day, field, radar, tiles, sun, bg } = o, cc = cx * cx + cy * cy + cz * cz - G * G;
  const DW = day.w, DH = day.h, D = day.px, F = field?.px, FW = field?.w, FH = field?.h, R = radar?.px, RN = radar?.n; let lastK = -1, T = null; const tn = tiles ? 2 ** tiles.z : 0;
  for (let j = 0, q = 0; j < h; j++) {
    let x = d0[0] + dy[0] * j, y = d0[1] + dy[1] * j, z = d0[2] + dy[2] * j;
    for (let i = 0; i < w; i++, q++, x += dx[0], y += dx[1], z += dx[2]) {
      const a = x * x + y * y + z * z, b = cx * x + cy * y + cz * z, s = b * b - a * cc;
      if (s < 0) { const near = -s / (b * b); buf[q] = near < .02 && b < 0 ? 0xff000000 | (0x2a + 90 * (1 - near / .02) | 0) << 16 | (0x23 + 80 * (1 - near / .02) | 0) << 8 | 0x05 + 30 * (1 - near / .02) : bg; continue; }
      const t = (-b - Math.sqrt(s)) / a, X = cx + t * x, Y = (cy + t * y) / G, Z = cz + t * z, u = (Math.atan2(-Z, X) + PI) / (2 * PI), yy = Y > 1 ? 1 : Y < -1 ? -1 : Y;
      let p, m = -1;
      if (tiles || R) { m = Math.abs(yy) < .9962 ? .5 - Math.log((1 + yy) / (1 - yy)) / (4 * PI) : -1; }
      p = 0; if (tiles && m >= 0) { const tx = u * tn, ty = m * tn, k = (ty | 0) * tn + (tx | 0); if (k !== lastK) { lastK = k; T = tiles.get(tx | 0, ty | 0); } if (T) p = T[((ty % 1) * 256 | 0) * 256 + ((tx % 1) * 256 | 0)]; }
      const v = .5 - Math.asin(yy) / PI; if (!p) p = D[Math.min(DH - 1, v * DH | 0) * DW + Math.min(DW - 1, u * DW | 0)];
      let r = p & 255, g = p >> 8 & 255, l = p >> 16 & 255;
      const e = (X * sun[0] + Y * sun[1] + Z * sun[2] + .12) / .28, k = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e); r *= .3 + .7 * k; g *= .38 + .62 * k; l *= .46 + .54 * k;
      if (F) { // bilinear, straight alpha
        const fx = u * FW - .5, fy = Math.min(FH - 1.001, Math.max(0, v * FH - .5)), ix = Math.floor(fx), iy = fy | 0, ax = fx - ix, ay = fy - iy, x0 = (ix + FW) % FW * 4, x1 = (ix + 1) % FW * 4, r0 = iy * FW * 4, r1 = r0 + FW * 4, A = (1 - ax) * (1 - ay), B = ax * (1 - ay), C = (1 - ax) * ay, E = ax * ay;
        const al = (F[r0 + x0 + 3] * A + F[r0 + x1 + 3] * B + F[r1 + x0 + 3] * C + F[r1 + x1 + 3] * E) / 255 * field.op;
        r += ((F[r0 + x0] * A + F[r0 + x1] * B + F[r1 + x0] * C + F[r1 + x1] * E) - r) * al; g += ((F[r0 + x0 + 1] * A + F[r0 + x1 + 1] * B + F[r1 + x0 + 1] * C + F[r1 + x1 + 1] * E) - g) * al; l += ((F[r0 + x0 + 2] * A + F[r0 + x1 + 2] * B + F[r1 + x0 + 2] * C + F[r1 + x1 + 2] * E) - l) * al;
      }
      if (R && m >= 0) { const c = R[Math.min(RN - 1, m * RN | 0) * RN + Math.min(RN - 1, u * RN | 0)], al = (c >>> 24) / 255 * radar.op; if (al) { r += ((c & 255) - r) * al; g += ((c >> 8 & 255) - g) * al; l += ((c >> 16 & 255) - l) * al; } }
      buf[q] = 0xff000000 | l << 16 | g << 8 | r;
    }
  }
}
// Lines: `seg` holds pairs of points on the unit sphere, `m` is the combined camera matrix. Tiny steps are merged.
export function strokes(ctx, seg, m, c, W, H) {
  ctx.beginPath(); let ex = 9, ey = 9, ez = 9, lx = 0, ly = 0, open = false;
  for (let i = 0; i < seg.length; i += 6) {
    const x = seg[i + 3], y = seg[i + 4], z = seg[i + 5]; if (x * c[0] + y * c[1] + z * c[2] < 1) { open = false; ex = 9; continue; }
    const joined = open && seg[i] === ex && seg[i + 1] === ey && seg[i + 2] === ez;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15], sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * W, sy = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * H; ex = x; ey = y; ez = z;
    if (joined) { if (Math.abs(sx - lx) + Math.abs(sy - ly) < 1.6) continue; if (sx > -50 && sx < W + 50 && sy > -50 && sy < H + 50 || lx > -50 && lx < W + 50 && ly > -50 && ly < H + 50) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); }
    else ctx.moveTo(sx, sy);
    lx = sx; ly = sy; open = true;
  }
  ctx.stroke();
}
