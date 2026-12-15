import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "..", "public", "icons");
fs.mkdirSync(OUT_DIR, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(tag, data) {
  const tagBuf = Buffer.from(tag, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tagBuf, data])), 0);
  return Buffer.concat([lenBuf, tagBuf, data, crcBuf]);
}

function samplePixel(nx, ny, maskable) {
  const scale = maskable ? 1.25 : 1.0;
  const x = (nx - 0.5) * scale + 0.5;
  const y = (ny - 0.5) * scale + 0.5;

  const t = Math.max(0, Math.min(1, (nx + ny) * 0.5));
  const bgR = Math.round(22 * (1 - t) + 20 * t);
  const bgG = Math.round(163 * (1 - t) + 83 * t);
  const bgB = Math.round(74 * (1 - t) + 45 * t);

  if (x < 0 || x > 1 || y < 0 || y > 1) {
    return [bgR, bgG, bgB, 255];
  }

  // Droplet silhouette: circle bottom (cx=0.5, cy=0.59, r=0.20) + upper taper to (0.5, 0.22)
  const dx = x - 0.5;
  const dy = y - 0.59;
  const inBottom = dx * dx + dy * dy <= 0.2 * 0.2;
  let inTop = false;
  if (y >= 0.22 && y <= 0.59) {
    const progress = (y - 0.22) / (0.59 - 0.22);
    const halfWidth = 0.2 * Math.pow(progress, 0.72);
    inTop = Math.abs(dx) <= halfWidth;
  }

  if (inBottom || inTop) {
    // Stem & leaf veins in emerald
    if (Math.abs(dx) <= 0.018 && y >= 0.44 && y <= 0.71) {
      return [21, 128, 61, 255];
    }
    if (dx < 0 && dx >= -0.11 && Math.abs(y - (0.58 + dx * 0.4)) <= 0.016) {
      return [21, 128, 61, 255];
    }
    if (dx > 0 && dx <= 0.11 && Math.abs(y - (0.52 - dx * 0.4)) <= 0.016) {
      return [21, 128, 61, 255];
    }
    return [255, 255, 255, 255];
  }

  // Subtle wireless arc top-right
  const adx = x - 0.65;
  const ady = y - 0.35;
  const dist = Math.hypot(adx, ady);
  if (adx > 0 && ady < 0 && dist >= 0.12 && dist <= 0.155) {
    return [134, 239, 172, 255];
  }

  return [bgR, bgG, bgB, 255];
}

function renderPng(size, maskable) {
  const rowLen = 1 + size * 4;
  const raw = Buffer.alloc(size * rowLen);
  for (let py = 0; py < size; py++) {
    const rowOff = py * rowLen;
    raw[rowOff] = 0;
    const ny = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const nx = (px + 0.5) / size;
      const [r, g, b, a] = samplePixel(nx, ny, maskable);
      const off = rowOff + 1 + px * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const targets = [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["icon-maskable-192.png", 192, true],
  ["icon-maskable-512.png", 512, true],
  ["apple-touch-icon.png", 180, true],
];

for (const [name, size, maskable] of targets) {
  fs.writeFileSync(path.join(OUT_DIR, name), renderPng(size, maskable));
}
console.log(`Generated ${targets.length} PlantPals PWA icons in public/icons/`);
