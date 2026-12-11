// Generates the PWA PNG icons into public/ with no dependencies (node:zlib only).
// Runs automatically before `npm run dev` and `npm run build`.
import fs from 'node:fs';
import zlib from 'node:zlib';

const BG = [11, 13, 18], ACCENT = [166, 243, 107], DARK = [20, 32, 14];
const SS = 4; // supersampling for smooth edges

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function inRoundedRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inTriangle(x, y, [ax, ay], [bx, by], [cx, cy]) {
  const s = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
  const d1 = s(x, y, ax, ay, bx, by), d2 = s(x, y, bx, by, cx, cy), d3 = s(x, y, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

function render(size, maskable) {
  // Maskable icons keep the artwork inside the central safe zone on a full-bleed background.
  const inset = maskable ? 0.2 : 0, a = size * inset, b = size * (1 - inset), w = b - a;
  const radius = maskable ? size * 0.12 : size * 0.22;
  const cx = a + w * 0.53, cy = a + w / 2, r = w * 0.24;
  const tri = [[cx - r * 0.8, cy - r], [cx - r * 0.8, cy + r], [cx + r * 0.95, cy]];
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
        let col = maskable ? BG : null;
        if (inRoundedRect(px, py, a, a, b, b, radius)) col = inTriangle(px, py, ...tri) ? DARK : ACCENT;
        if (col) { rr += col[0]; gg += col[1]; bb += col[2]; aa += 255; }
      }
      const n = SS * SS, o = y * (size * 4 + 1) + 1 + x * 4, cov = aa / 255;
      raw[o] = cov ? Math.round(rr / cov) : 0; raw[o + 1] = cov ? Math.round(gg / cov) : 0;
      raw[o + 2] = cov ? Math.round(bb / cov) : 0; raw[o + 3] = Math.round(aa / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

fs.mkdirSync('public', { recursive: true });
for (const [name, size, maskable] of [['icon-192', 192, false], ['icon-512', 512, false], ['icon-maskable-512', 512, true], ['apple-touch-icon', 180, true]]) {
  fs.writeFileSync(`public/${name}.png`, render(size, maskable));
}
console.log('PWA icons generated in public/');
