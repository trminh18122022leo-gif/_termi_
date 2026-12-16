import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'apps/desktop/build-resources');
fs.mkdirSync(outDir, { recursive: true });

// Original Graphite Glass Termi icon: rounded squircle #1A202B on #101216 with subtle #414A59 border
// and minimalist ">_" prompt glyph in #AEC3F0 (accent) & #E5E8F1 (primary text).

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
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

function renderIconRgba(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const s = size;
  const cx = (s - 1) / 2;
  const cy = (s - 1) / 2;
  const half = s * 0.44;
  const radius = s * 0.11;

  const setPixel = (x, y, r, g, b, a) => {
    const idx = (y * s + x) * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    pixels[idx] = Math.round(r * alpha + pixels[idx] * inv);
    pixels[idx + 1] = Math.round(g * alpha + pixels[idx + 1] * inv);
    pixels[idx + 2] = Math.round(b * alpha + pixels[idx + 2] * inv);
    pixels[idx + 3] = Math.min(255, Math.round(a + pixels[idx + 3] * inv));
  };

  // Signed distance for rounded box
  const sdRoundBox = (px, py, bx, by, r) => {
    const qx = Math.abs(px) - bx + r;
    const qy = Math.abs(py) - by + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };

  // Distance to line segment
  const sdSegment = (px, py, ax, ay, bx, by) => {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  };

  const stroke = Math.max(1.8, s * 0.042);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = sdRoundBox(dx, dy, half, half, radius);
      if (d <= 1.2) {
        const edgeAlpha = d <= 0 ? 255 : Math.max(0, Math.round((1 - d / 1.2) * 255));
        // Subtle vertical graphite sheen (#202735 -> #12161D)
        const t = (y / s);
        const bgR = Math.round(32 * (1 - t) + 17 * t);
        const bgG = Math.round(39 * (1 - t) + 21 * t);
        const bgB = Math.round(53 * (1 - t) + 29 * t);
        setPixel(x, y, bgR, bgG, bgB, edgeAlpha);

        // Subtle inner rim highlight (#4A5568)
        const rim = Math.abs(d + s * 0.012);
        if (rim < s * 0.014 && d <= 0) {
          const rimA = Math.round((1 - rim / (s * 0.014)) * 120);
          setPixel(x, y, 120, 138, 170, rimA);
        }
      }

      // ">" chevron in Graphite Glass accent (#AEC3F0)
      const d1 = sdSegment(x, y, s * 0.27, s * 0.34, s * 0.47, s * 0.50);
      const d2 = sdSegment(x, y, s * 0.47, s * 0.50, s * 0.27, s * 0.66);
      const dChev = Math.min(d1, d2);
      if (dChev <= stroke + 1.1) {
        const a = dChev <= stroke ? 255 : Math.max(0, Math.round((1 - (dChev - stroke) / 1.1) * 255));
        setPixel(x, y, 174, 195, 240, a);
      }

      // "_" cursor bar in crisp primary text (#E5E8F1)
      const dBar = sdSegment(x, y, s * 0.54, s * 0.65, s * 0.74, s * 0.65);
      if (dBar <= stroke + 1.1) {
        const a = dBar <= stroke ? 255 : Math.max(0, Math.round((1 - (dBar - stroke) / 1.1) * 255));
        setPixel(x, y, 229, 232, 241, a);
      }
    }
  }

  return pixels;
}

function encodePng(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffersWithSizes.map((x) => x.png)]);
}

const png512 = encodePng(512, renderIconRgba(512));
const png256 = encodePng(256, renderIconRgba(256));
const png64 = encodePng(64, renderIconRgba(64));
const png32 = encodePng(32, renderIconRgba(32));
const png16 = encodePng(16, renderIconRgba(16));

fs.writeFileSync(path.join(outDir, 'icon.png'), png512);
fs.writeFileSync(
  path.join(outDir, 'icon.ico'),
  encodeIco([
    { size: 256, png: png256 },
    { size: 64, png: png64 },
    { size: 32, png: png32 },
    { size: 16, png: png16 },
  ])
);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#202735"/>
      <stop offset="100%" stop-color="#11151D"/>
    </linearGradient>
  </defs>
  <rect x="30" y="30" width="452" height="452" rx="96" fill="url(#bg)" stroke="#4A5568" stroke-width="10"/>
  <path d="M138 174 L240 256 L138 338" fill="none" stroke="#AEC3F0" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="276" y1="334" x2="378" y2="334" stroke="#E5E8F1" stroke-width="34" stroke-linecap="round"/>
</svg>
`;
fs.writeFileSync(path.join(outDir, 'icon.svg'), svg, 'utf8');

function encodePngRect(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderWideBannerRgba(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  // Graphite Glass background #101216 -> #1A202B
  for (let y = 0; y < height; y++) {
    const t = y / height;
    const r = Math.round(16 * (1 - t) + 26 * t);
    const g = Math.round(18 * (1 - t) + 32 * t);
    const b = Math.round(22 * (1 - t) + 43 * t);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }
  // Composite centered 110x110 square icon
  const iconSize = 110;
  const iconRgba = renderIconRgba(iconSize);
  const ox = Math.floor((width - iconSize) / 2);
  const oy = Math.floor((height - iconSize) / 2);
  for (let y = 0; y < iconSize; y++) {
    for (let x = 0; x < iconSize; x++) {
      const sIdx = (y * iconSize + x) * 4;
      const a = iconRgba[sIdx + 3] / 255;
      if (a <= 0) continue;
      const dIdx = ((oy + y) * width + (ox + x)) * 4;
      pixels[dIdx] = Math.round(iconRgba[sIdx] * a + pixels[dIdx] * (1 - a));
      pixels[dIdx + 1] = Math.round(iconRgba[sIdx + 1] * a + pixels[dIdx + 1] * (1 - a));
      pixels[dIdx + 2] = Math.round(iconRgba[sIdx + 2] * a + pixels[dIdx + 2] * (1 - a));
      pixels[dIdx + 3] = 255;
    }
  }
  return pixels;
}

const appxDir = path.join(outDir, 'appx');
fs.mkdirSync(appxDir, { recursive: true });
fs.writeFileSync(path.join(appxDir, 'Square44x44Logo.png'), encodePng(44, renderIconRgba(44)));
fs.writeFileSync(path.join(appxDir, 'StoreLogo.png'), encodePng(50, renderIconRgba(50)));
fs.writeFileSync(path.join(appxDir, 'Square150x150Logo.png'), encodePng(150, renderIconRgba(150)));
fs.writeFileSync(path.join(appxDir, 'Square310x310Logo.png'), encodePng(310, renderIconRgba(310)));
fs.writeFileSync(path.join(appxDir, 'Wide310x150Logo.png'), encodePngRect(310, 150, renderWideBannerRgba(310, 150)));

console.log('Generated Termi icons & Microsoft Store MSIX assets in', outDir);
