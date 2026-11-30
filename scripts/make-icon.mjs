import { promises as fs } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const GRID = 32;
const SCALE = 8;
const SIZE = GRID * SCALE;
const OUT = path.resolve('build', 'icon.png');

const grid = Buffer.alloc(GRID * GRID * 4);

function set(x, y, [r, g, b, a = 255]) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
  const offset = (y * GRID + x) * 4;
  grid[offset] = r;
  grid[offset + 1] = g;
  grid[offset + 2] = b;
  grid[offset + 3] = a;
}

function fill(x0, y0, x1, y1, color) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) set(x, y, color);
  }
}

const ink = [11, 14, 18];
const card = [17, 21, 28];
const line = [38, 49, 61];
const lineLight = [61, 81, 99];
const paper = [232, 214, 174];
const paperLight = [240, 217, 168];
const paperShade = [201, 178, 135];
const filter = [185, 122, 74];
const filterDark = [138, 87, 53];
const filterLight = [217, 154, 99];
const ember = [255, 123, 57];
const emberHot = [255, 209, 102];
const smoke = [213, 219, 224, 190];

// Rounded dark tile with a 1px border and cut pixel corners.
for (let y = 0; y < GRID; y += 1) {
  for (let x = 0; x < GRID; x += 1) {
    const cut =
      (x < 3 && y < 3) || (x >= GRID - 3 && y < 3) ||
      (x < 3 && y >= GRID - 3) || (x >= GRID - 3 && y >= GRID - 3);
    if (cut) continue;

    const border =
      x === 0 || y === 0 || x === GRID - 1 || y === GRID - 1 ||
      ((x === 1 || y === 1 || x === GRID - 2 || y === GRID - 2) &&
        !(x < 3 || y < 3 || x >= GRID - 3 || y >= GRID - 3));

    set(x, y, border ? line : card);
  }
}

fill(2, 2, 3, 3, lineLight);

// Shadow under the cigarette.
fill(6, 24, 27, 25, [8, 11, 15, 140]);

// Cigarette outline and body.
fill(5, 18, 27, 18, ink);
fill(5, 23, 27, 23, ink);
fill(5, 19, 5, 22, ink);
fill(27, 19, 27, 22, ink);

fill(6, 19, 12, 22, filter);
fill(6, 19, 6, 22, filterDark);
fill(7, 20, 11, 20, filterLight);
fill(7, 22, 11, 22, filterDark);

fill(13, 19, 24, 22, paper);
fill(13, 19, 13, 22, paperShade);
fill(14, 19, 24, 19, paperLight);

fill(25, 19, 26, 22, ember);
fill(26, 20, 26, 21, emberHot);

// Ember glow.
set(24, 17, [255, 123, 57, 90]);
set(27, 17, [255, 123, 57, 70]);
set(25, 16, [255, 209, 102, 110]);
set(24, 24, [255, 123, 57, 60]);

// Smoke.
set(22, 15, smoke);
set(23, 13, smoke);
set(21, 11, smoke);
set(22, 8, smoke);
set(20, 6, [213, 219, 224, 150]);
set(23, 5, [213, 219, 224, 110]);

// Enlarge the 32x32 grid with nearest-neighbour to 256x256.
const pixels = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    const sourceX = Math.floor(x / SCALE);
    const sourceY = Math.floor(y / SCALE);
    const from = (sourceY * GRID + sourceX) * 4;
    const to = (y * SIZE + x) * 4;
    grid.copy(pixels, to, from, from + 4);
  }
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const rowLength = SIZE * 4;
const raw = Buffer.alloc(SIZE * (rowLength + 1));
for (let y = 0; y < SIZE; y += 1) {
  raw[y * (rowLength + 1)] = 0;
  pixels.copy(raw, y * (rowLength + 1) + 1, y * rowLength, (y + 1) * rowLength);
}

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const png = Buffer.concat([
  signature,
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, png);
console.log(`Wrote ${OUT} (${SIZE}x${SIZE}, ${png.length} bytes)`);
