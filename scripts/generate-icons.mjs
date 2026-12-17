import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'apps/desktop/build-resources');
const appxDir = path.join(outDir, 'appx');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(appxDir, { recursive: true });

// ============================================================================
// Termi v2 Brand Icon — "Graphite Universe Prompt"
// Apple-inspired continuous superellipse squircle (n = 4.6) on deep Graphite Glass,
// soft ambient specular sheen, beveled glass rim, luminous `>_` command monogram,
// and an understated four-point orbital spark at >= 32px ("Your command universe").
// Rendered using 4x4 supersampling (16 samples/px) for razor-sharp edges.
// ============================================================================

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

function encodePngRect(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

function encodePng(size, rgba) {
  return encodePngRect(size, size, rgba);
}

function encodeIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffersWithSizes.map((x) => x.png)]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0 ? clamp01((pax * bax + pay * bay) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h);
}

// Continuous Apple-style superellipse signed distance approximation in normalized [-1..1] coords
function squircleField(nx, ny, radiusNorm, exp = 4.6) {
  const ax = Math.abs(nx) / radiusNorm;
  const ay = Math.abs(ny) / radiusNorm;
  return Math.pow(Math.pow(ax, exp) + Math.pow(ay, exp), 1 / exp) - 1;
}

// 4-point subtle star distance (for cosmic command spark at >= 32px)
function starDist(px, py, sx, sy, arm) {
  const dx = Math.abs(px - sx);
  const dy = Math.abs(py - sy);
  // Diamond-concave blend
  const diag = (dx + dy) * 0.72;
  const cross = Math.min(dx, dy) + Math.max(dx, dy) * 0.28;
  return (diag * 0.55 + cross * 0.45) - arm * 0.34;
}

/**
 * Samples the Termi v2 logo at normalized coordinates u, v in [0..1]
 * returning linear-blended premultiplied RGBA [0..255].
 */
function sampleIconPixel(u, v, targetSize, options = {}) {
  const { fullBleed = false } = options;
  const nx = u * 2 - 1;
  const ny = v * 2 - 1;
  const halfExtent = fullBleed ? 0.96 : 0.875;
  const aaPx = 1.6 / targetSize;

  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;

  const over = (sr, sg, sb, sa) => {
    const k = clamp01(sa);
    const inv = 1 - k;
    r = sr * k + r * inv;
    g = sg * k + g * inv;
    b = sb * k + b * inv;
    a = k + a * inv;
  };

  // Subtle ambient drop shadow under floating squircle
  if (!fullBleed) {
    const shadowF = squircleField(nx, ny - 0.04, halfExtent + 0.02, 4.6);
    if (shadowF < 0.09) {
      const sAlpha = smoothstep(0.09, -0.02, shadowF) * 0.36;
      over(4, 6, 10, sAlpha);
    }
  }

  const sf = squircleField(nx, ny, halfExtent, 4.6);
  const bodyAlpha = 1 - smoothstep(-aaPx, aaPx, sf);

  if (bodyAlpha > 0.001) {
    // Deep Graphite Glass gradient: top #252E40 -> mid #161C27 -> bottom #0F131B
    const vt = clamp01((v - 0.08) / 0.84);
    let br = 37 * (1 - vt) + 15 * vt;
    let bg = 46 * (1 - vt) + 19 * vt;
    let bb = 64 * (1 - vt) + 27 * vt;

    // Subtle upper-left specular glass sheen (#4C6796)
    const sheenDist = Math.hypot((u - 0.34) * 1.15, (v - 0.24) * 1.35);
    const sheen = Math.pow(clamp01(1 - sheenDist), 2.1) * 0.28;
    br += 78 * sheen;
    bg += 108 * sheen;
    bb += 164 * sheen;

    // Subtle ambient accent glow behind chevron center
    const glowDist = Math.hypot(u - 0.39, v - 0.5);
    const glow = Math.pow(clamp01(1 - glowDist * 2.2), 2.0) * 0.14;
    br += 120 * glow;
    bg += 155 * glow;
    bb += 235 * glow;

    // Inner Apple-style top glass rim highlight & slate edge border
    const borderDist = Math.abs(sf + 0.022);
    const rimMask = clamp01(1 - borderDist / (0.024 + aaPx));
    if (rimMask > 0) {
      const topSpecular = clamp01(1.18 - v * 1.25);
      const rimR = 148 * topSpecular + 52 * (1 - topSpecular);
      const rimG = 178 * topSpecular + 62 * (1 - topSpecular);
      const rimB = 232 * topSpecular + 80 * (1 - topSpecular);
      const rimStrength = (0.18 + 0.42 * topSpecular) * rimMask;
      br = br * (1 - rimStrength) + rimR * rimStrength;
      bg = bg * (1 - rimStrength) + rimG * rimStrength;
      bb = bb * (1 - rimStrength) + rimB * rimStrength;
    }

    over(br, bg, bb, bodyAlpha);
  }

  // Glyph scale slightly larger at tiny tray/favicon sizes (16/24px) for legibility
  const tinyBoost = targetSize <= 24 ? 1.07 : 1.0;
  const stroke = 0.056 * tinyBoost;

  // 1. Crisp geometric ">" chevron (Graphite Accent #E2ECFF -> #8AA9EB gradient)
  const cxLeft = 0.29;
  const cxTip = 0.495;
  const cyTop = 0.345;
  const cyMid = 0.51;
  const cyBot = 0.675;
  const dChev = Math.min(
    sdSegment(u, v, cxLeft, cyTop, cxTip, cyMid),
    sdSegment(u, v, cxTip, cyMid, cxLeft, cyBot)
  );
  const chevAlpha = 1 - smoothstep(stroke - aaPx, stroke + aaPx, dChev);
  if (chevAlpha > 0.001) {
    const gt = clamp01((v - cyTop) / (cyBot - cyTop));
    const cr = 226 * (1 - gt) + 136 * gt;
    const cg = 237 * (1 - gt) + 170 * gt;
    const cb = 255 * (1 - gt) + 236 * gt;
    over(cr, cg, cb, chevAlpha);
  }

  // 2. Crisp command bar "_" in crisp primary foreground (#EEF2FA)
  const barY = 0.665;
  const dBar = sdSegment(u, v, 0.535, barY, 0.725, barY);
  const barAlpha = 1 - smoothstep(stroke * 0.92 - aaPx, stroke * 0.92 + aaPx, dBar);
  if (barAlpha > 0.001) {
    over(238, 242, 250, barAlpha);
  }

  // 3. Minimalist orbital command spark ("Your command universe") at >= 32px
  if (targetSize >= 32) {
    const starX = 0.695;
    const starY = 0.335;
    const dStar = starDist(u, v, starX, starY, 0.145);
    const starAlpha = 1 - smoothstep(-aaPx, aaPx, dStar);
    if (starAlpha > 0.001) {
      // Soft mint-ice accent (#9CE3BC)
      over(156, 227, 188, starAlpha * 0.95);
    }

    // Subtle secondary micro-dot next to spark at >= 64px
    if (targetSize >= 64) {
      const dMicro = Math.hypot(u - 0.605, v - 0.285) - 0.017;
      const microAlpha = 1 - smoothstep(-aaPx, aaPx, dMicro);
      if (microAlpha > 0.001) {
        over(174, 195, 240, microAlpha * 0.68);
      }
    }
  }

  return [r, g, b, a];
}

function renderIconRgba(size, options = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const ss = size >= 256 ? 2 : 4; // 4x4 supersampling on smaller sizes, 2x2 on large
  const invSamples = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [pr, pg, pb, pa] = sampleIconPixel(u, v, size, options);
          sr += pr;
          sg += pg;
          sb += pb;
          sa += pa;
        }
      }

      const idx = (y * size + x) * 4;
      pixels[idx] = Math.min(255, Math.round(sr * invSamples));
      pixels[idx + 1] = Math.min(255, Math.round(sg * invSamples));
      pixels[idx + 2] = Math.min(255, Math.round(sb * invSamples));
      pixels[idx + 3] = Math.min(255, Math.round(sa * invSamples * 255));
    }
  }
  return pixels;
}

function renderWideBannerRgba(width, height, emblemScale = 0.72) {
  const pixels = Buffer.alloc(width * height * 4);
  // Subtle Graphite Glass wide backdrop (#101216 -> #1A2230 with gentle center radial glow)
  for (let y = 0; y < height; y++) {
    const vt = y / height;
    for (let x = 0; x < width; x++) {
      const ut = x / width;
      const centerGlow = Math.pow(clamp01(1 - Math.hypot((ut - 0.5) * 1.4, (vt - 0.45) * 1.6)), 2.2) * 0.25;
      const r = Math.min(255, Math.round(16 * (1 - vt) + 24 * vt + 64 * centerGlow));
      const g = Math.min(255, Math.round(19 * (1 - vt) + 30 * vt + 84 * centerGlow));
      const b = Math.min(255, Math.round(25 * (1 - vt) + 42 * vt + 132 * centerGlow));
      const idx = (y * width + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }

  const iconSize = Math.round(Math.min(width, height) * emblemScale);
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

// 1. Desktop & Cross-Platform App Icons
const png1024 = encodePng(1024, renderIconRgba(1024));
const png512 = encodePng(512, renderIconRgba(512));
const icoSizes = [256, 128, 64, 48, 32, 24, 16];
const icoEntries = icoSizes.map((sz) => ({
  size: sz,
  png: encodePng(sz, renderIconRgba(sz)),
}));

fs.writeFileSync(path.join(outDir, 'icon-1024.png'), png1024);
fs.writeFileSync(path.join(outDir, 'icon.png'), png512);
fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeIco(icoEntries));

// Keep master SVG vector synced with the pixel renderer
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#252E40"/>
      <stop offset="52%" stop-color="#161C27"/>
      <stop offset="100%" stop-color="#0F131B"/>
    </linearGradient>
    <radialGradient id="sheen" cx="34%" cy="24%" r="55%">
      <stop offset="0%" stop-color="#5B7AB0" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#161C27" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#8FAEEB" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="#2E3748" stop-opacity="0.45"/>
    </linearGradient>
    <linearGradient id="chev" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#E2EDFF"/>
      <stop offset="100%" stop-color="#88AAEC"/>
    </linearGradient>
  </defs>
  <rect x="32" y="32" width="448" height="448" rx="108" fill="url(#bg)" stroke="url(#rim)" stroke-width="6"/>
  <rect x="32" y="32" width="448" height="448" rx="108" fill="url(#sheen)"/>
  <path d="M148 176 L253 261 L148 346" fill="none" stroke="url(#chev)" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="274" y1="340" x2="371" y2="340" stroke="#EEF2FA" stroke-width="32" stroke-linecap="round"/>
  <path d="M356 146 Q358 170 382 172 Q358 174 356 198 Q354 174 330 172 Q354 170 356 146 Z" fill="#9CE3BC"/>
  <circle cx="310" cy="146" r="8" fill="#AEC3F0" fill-opacity="0.72"/>
</svg>
`;
fs.writeFileSync(path.join(outDir, 'icon.svg'), svg, 'utf8');

// 2. Full Microsoft Store MSIX / AppX Asset Suite (matched directly to electron-builder AppXTarget)
// Clean stale assets first so scale/tile filenames stay deterministic
for (const old of fs.readdirSync(appxDir)) {
  if (old.endsWith('.png')) fs.unlinkSync(path.join(appxDir, old));
}

// Required base tiles & scale-200 variants
fs.writeFileSync(path.join(appxDir, 'StoreLogo.png'), encodePng(50, renderIconRgba(50)));
fs.writeFileSync(path.join(appxDir, 'StoreLogo.scale-100.png'), encodePng(50, renderIconRgba(50)));
fs.writeFileSync(path.join(appxDir, 'StoreLogo.scale-200.png'), encodePng(100, renderIconRgba(100)));

fs.writeFileSync(path.join(appxDir, 'Square44x44Logo.png'), encodePng(44, renderIconRgba(44)));
fs.writeFileSync(path.join(appxDir, 'Square44x44Logo.scale-100.png'), encodePng(44, renderIconRgba(44)));
fs.writeFileSync(path.join(appxDir, 'Square44x44Logo.scale-200.png'), encodePng(88, renderIconRgba(88)));

// Unplated Windows 11 Taskbar & Start sizes (prevents grey square tile plate behind icon)
for (const ts of [16, 24, 32, 48, 256]) {
  fs.writeFileSync(
    path.join(appxDir, `Square44x44Logo.targetsize-${ts}_altform-unplated.png`),
    encodePng(ts, renderIconRgba(ts))
  );
}

fs.writeFileSync(path.join(appxDir, 'Square150x150Logo.png'), encodePng(150, renderIconRgba(150)));
fs.writeFileSync(path.join(appxDir, 'Square150x150Logo.scale-100.png'), encodePng(150, renderIconRgba(150)));
fs.writeFileSync(path.join(appxDir, 'Square150x150Logo.scale-200.png'), encodePng(300, renderIconRgba(300)));

// Named per electron-builder AppXTarget (`SmallTile.png`, `LargeTile.png`, `Wide310x150Logo.png`, `SplashScreen.png`)
fs.writeFileSync(path.join(appxDir, 'SmallTile.png'), encodePng(71, renderIconRgba(71)));
fs.writeFileSync(path.join(appxDir, 'SmallTile.scale-200.png'), encodePng(142, renderIconRgba(142)));
fs.writeFileSync(path.join(appxDir, 'LargeTile.png'), encodePng(310, renderIconRgba(310)));
fs.writeFileSync(path.join(appxDir, 'LargeTile.scale-200.png'), encodePng(620, renderIconRgba(620)));

fs.writeFileSync(
  path.join(appxDir, 'Wide310x150Logo.png'),
  encodePngRect(310, 150, renderWideBannerRgba(310, 150, 0.72))
);
fs.writeFileSync(
  path.join(appxDir, 'Wide310x150Logo.scale-200.png'),
  encodePngRect(620, 300, renderWideBannerRgba(620, 300, 0.72))
);

fs.writeFileSync(
  path.join(appxDir, 'SplashScreen.png'),
  encodePngRect(620, 300, renderWideBannerRgba(620, 300, 0.54))
);

// Copy crisp brand emblem to assets/screenshots for README usage
const brandPreviewDir = path.resolve(process.cwd(), 'assets', 'screenshots');
fs.mkdirSync(brandPreviewDir, { recursive: true });
fs.writeFileSync(path.join(brandPreviewDir, 'logo-preview.png'), png512);

console.log('Generated Termi v2 Graphite Universe icons & full MSIX Store asset suite in', outDir);
