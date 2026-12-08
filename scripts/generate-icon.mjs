import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = 256;
const pixels = Buffer.alloc(SIZE * SIZE * 4);

function setPixel(x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const idx = (y * SIZE + x) * 4;
  if (a === 255) {
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = 255;
  } else if (a > 0) {
    const srcA = a / 255;
    const dstA = pixels[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA > 0) {
      pixels[idx] = Math.round((r * srcA + pixels[idx] * dstA * (1 - srcA)) / outA);
      pixels[idx + 1] = Math.round((g * srcA + pixels[idx + 1] * dstA * (1 - srcA)) / outA);
      pixels[idx + 2] = Math.round((b * srcA + pixels[idx + 2] * dstA * (1 - srcA)) / outA);
      pixels[idx + 3] = Math.round(outA * 255);
    }
  }
}

function drawRoundedRect(x0, y0, w, h, radius, r, g, b, a = 255) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      let dx = 0;
      let dy = 0;
      if (x < x0 + radius) dx = x0 + radius - x;
      else if (x > x0 + w - radius - 1) dx = x - (x0 + w - radius - 1);
      if (y < y0 + radius) dy = y0 + radius - y;
      else if (y > y0 + h - radius - 1) dy = y - (y0 + h - radius - 1);
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        const edge = Math.min(1, Math.max(0, radius - dist + 0.5));
        setPixel(x, y, r, g, b, Math.round(a * edge));
      }
    }
  }
}

function drawLine(x0, y0, x1, y1, thickness, r, g, b, a = 255) {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - thickness - 2));
  const maxX = Math.min(SIZE - 1, Math.ceil(Math.max(x0, x1) + thickness + 2));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - thickness - 2));
  const maxY = Math.min(SIZE - 1, Math.ceil(Math.max(y0, y1) + thickness + 2));
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy || 1;
  const half = thickness / 2;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * vx + (y - y0) * vy) / lenSq));
      const px = x0 + t * vx;
      const py = y0 + t * vy;
      const d = Math.hypot(x - px, y - py);
      if (d <= half + 1) {
        const alpha = Math.min(1, Math.max(0, half + 0.6 - d));
        setPixel(x, y, r, g, b, Math.round(a * alpha));
      }
    }
  }
}

function drawCircle(cx, cy, radius, r, g, b, a = 255) {
  for (let y = Math.floor(cy - radius - 2); y <= Math.ceil(cy + radius + 2); y++) {
    for (let x = Math.floor(cx - radius - 2); x <= Math.ceil(cx + radius + 2); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= radius + 1) {
        const alpha = Math.min(1, Math.max(0, radius + 0.5 - d));
        setPixel(x, y, r, g, b, Math.round(a * alpha));
      }
    }
  }
}

function drawArc(cx, cy, radius, thickness, aStart, aEnd, r, g, b, a = 255) {
  const half = thickness / 2;
  const inRange = (ang) => {
    const twoPi = Math.PI * 2;
    const norm = ((ang - aStart) % twoPi + twoPi) % twoPi;
    const span = ((aEnd - aStart) % twoPi + twoPi) % twoPi;
    return norm <= span;
  };
  for (let y = Math.floor(cy - radius - half - 2); y <= Math.ceil(cy + radius + half + 2); y++) {
    for (let x = Math.floor(cx - radius - half - 2); x <= Math.ceil(cx + radius + half + 2); x++) {
      const d = Math.abs(Math.hypot(x - cx, y - cy) - radius);
      if (d <= half + 1) {
        const ang = Math.atan2(y - cy, x - cx);
        if (inRange(ang)) {
          const alpha = Math.min(1, Math.max(0, half + 0.5 - d));
          setPixel(x, y, r, g, b, Math.round(a * alpha));
        }
      }
    }
  }
}

// 1. Dark slate rounded square background + subtle sky border
drawRoundedRect(12, 12, 232, 232, 46, 15, 23, 42, 255);
drawRoundedRect(16, 16, 224, 224, 42, 2, 6, 23, 255);

// Subtle inner glow ring
for (let y = 16; y < 240; y++) {
  for (let x = 16; x < 240; x++) {
    const d = Math.hypot(x - 128, y - 92);
    if (d < 110) {
      const glow = Math.pow(1 - d / 110, 2) * 34;
      setPixel(x, y, 56, 189, 248, Math.round(glow));
    }
  }
}

// 2. Telecom Base Station Tower silhouette
const cx = 128;
const topY = 82;
const botY = 204;

// Signal waves (left & right arcs)
drawArc(cx, topY, 34, 8, -0.75, 0.75, 56, 189, 248, 240);
drawArc(cx, topY, 60, 8, -0.78, 0.78, 14, 165, 233, 200);
drawArc(cx, topY, 34, 8, Math.PI - 0.75, Math.PI + 0.75, 56, 189, 248, 240);
drawArc(cx, topY, 60, 8, Math.PI - 0.78, Math.PI + 0.78, 14, 165, 233, 200);

// Tower legs & cross braces
drawLine(cx, topY + 8, cx - 42, botY, 10, 226, 232, 240, 255);
drawLine(cx, topY + 8, cx + 42, botY, 10, 226, 232, 240, 255);
drawLine(cx - 22, 144, cx + 22, 144, 7, 148, 163, 184, 255);
drawLine(cx - 34, 178, cx + 34, 178, 7, 148, 163, 184, 255);
drawLine(cx - 20, 144, cx + 32, 178, 5, 100, 116, 139, 230);
drawLine(cx + 20, 144, cx - 32, 178, 5, 100, 116, 139, 230);

// Antenna emitter core (emerald/sky beacon)
drawCircle(cx, topY, 15, 56, 189, 248, 255);
drawCircle(cx, topY, 7, 248, 250, 252, 255);

// Bottom cascade nodes indicator dots
drawCircle(cx - 56, botY - 4, 7, 52, 211, 153, 255);
drawCircle(cx + 56, botY - 4, 7, 251, 191, 36, 255);

// Encode PNG
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function wrapPngAsIco(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(1, 4); // count = 1

  const entry = Buffer.alloc(16);
  entry[0] = 0; // 0 => 256px
  entry[1] = 0; // 0 => 256px
  entry[2] = 0; // color palette
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8); // size
  entry.writeUInt32LE(6 + 16, 12); // offset

  return Buffer.concat([header, entry, pngBuf]);
}

const buildDir = path.resolve('build');
fs.mkdirSync(buildDir, { recursive: true });
const png = encodePng(SIZE, SIZE, pixels);
fs.writeFileSync(path.join(buildDir, 'icon.png'), png);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), wrapPngAsIco(png));
console.log('[generate-icon] Created build/icon.png and build/icon.ico');
