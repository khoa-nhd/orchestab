// Draws public/icons/*.png: three tab bars on a rounded square.
import { mkdir, writeFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';

const BACK = [79, 124, 255];
const BARS = [[0.22, 0.24, 0.78, 0.38], [0.22, 0.43, 0.64, 0.57], [0.22, 0.62, 0.78, 0.76]];
const SAMPLES = 4;

function inRounded(x, y, left, top, right, bottom, radius) {
  const dx = Math.max(left + radius - x, 0, x - (right - radius));
  const dy = Math.max(top + radius - y, 0, y - (bottom - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function colorAt(x, y) {
  if (!inRounded(x, y, 0, 0, 1, 1, 0.22)) return [0, 0, 0, 0];
  return BARS.some(([l, t, r, b]) => inRounded(x, y, l, t, r, b, 0.07)) ? [255, 255, 255, 1] : [...BACK, 1];
}

function pixel(px, py, size) {
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < SAMPLES * SAMPLES; i++) {
    const c = colorAt((px + (i % SAMPLES + 0.5) / SAMPLES) / size, (py + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES) / size);
    for (let k = 0; k < 3; k++) sum[k] += c[k] * c[3];
    sum[3] += c[3];
  }
  if (sum[3] === 0) return sum;
  return [...sum.slice(0, 3).map((v) => Math.round(v / sum[3])), Math.round(sum[3] / SAMPLES ** 2 * 255)];
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Array.from({ length: size }, (_, y) => [0, ...Array.from({ length: size }, (_, x) => pixel(x, y, size)).flat()]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

await mkdir('public/icons', { recursive: true });
for (const size of [16, 32, 48, 128]) await writeFile(`public/icons/${size}.png`, png(size));
