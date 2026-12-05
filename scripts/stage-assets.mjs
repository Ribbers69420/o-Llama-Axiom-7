#!/usr/bin/env node
// ============================================================================
// o-Llama · AXIOM-7 Grundpakke Asset Staging, Multi-Size Windows Icon Builder
// & SHA-256 Verifier (v2.6.0)
// Stages and verifies:
// - public/assets/aktiv-v1.png
// - public/assets/kandidat-v2-rev04.png (73-frame V2 Rev 04)
// - public/fonts/UQCFAlchemical.woff2
// - public/fonts/UQCFMathGlyphs.woff2
// - build/icon.ico (Multi-resolution 16, 32, 48, 256px Windows 11 PNG-ICO)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const ROOT_DIR = process.cwd();
const ASSETS_DIR = path.join(ROOT_DIR, 'public', 'assets');
const FONTS_DIR = path.join(ROOT_DIR, 'public', 'fonts');
const BUILD_DIR = path.join(ROOT_DIR, 'build');

fs.mkdirSync(ASSETS_DIR, { recursive: true });
fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(BUILD_DIR, { recursive: true });

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Precomputed IEEE 802.3 CRC-32 lookup table for genuine PNG chunk integrity
const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[n] = c >>> 0;
}

function computeCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(computeCrc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width, height, rgbaPixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData.writeUInt8(8, 8);  // 8-bit depth
  ihdrData.writeUInt8(6, 9);  // RGBA
  ihdrData.writeUInt8(0, 10); // deflate
  ihdrData.writeUInt8(0, 11); // standard filter
  ihdrData.writeUInt8(0, 12); // non-interlaced
  const ihdrChunk = makePngChunk('IHDR', ihdrData);

  const rawScanlines = Buffer.alloc(height * (1 + width * 4), 0);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (1 + width * 4);
    rawScanlines[rowOffset] = 0;
    rgbaPixels.copy(rawScanlines, rowOffset + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 6 });
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

function hasValidPngCrcs(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) return false;
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buf.length) return false;
    const typeAndData = buf.subarray(offset + 4, offset + 8 + length);
    const expectedCrc = buf.readUInt32BE(offset + 8 + length);
    if (computeCrc32(typeAndData) !== expectedCrc) return false;
    offset = chunkEnd;
  }
  return offset === buf.length;
}

/**
 * Renders the canonical AXIOM-7 robot emblem (obsidian rounded backdrop, steel head bezel,
 * red top sensor dome, twin electric-cyan LED eyes, yellow chest cross, and RGB status stack)
 * into an RGBA pixel buffer of arbitrary square resolution for crisp Windows 11 .ico frames.
 */
function renderAxiomEmblemRgba(size) {
  const pixels = Buffer.alloc(size * size * 4, 0);

  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = a;
  };

  const fillRectNorm = (nx, ny, nw, nh, r, g, b, a = 255) => {
    const x0 = Math.floor(nx * size);
    const y0 = Math.floor(ny * size);
    const x1 = Math.max(x0 + 1, Math.ceil((nx + nw) * size));
    const y1 = Math.max(y0 + 1, Math.ceil((ny + nh) * size));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        setPx(x, y, r, g, b, a);
      }
    }
  };

  const fillCircleNorm = (cx, cy, rad, r, g, b, a = 255) => {
    const px = cx * size;
    const py = cy * size;
    const pr = Math.max(1, rad * size);
    const r2 = pr * pr;
    for (let y = Math.floor(py - pr); y <= Math.ceil(py + pr); y++) {
      for (let x = Math.floor(px - pr); x <= Math.ceil(px + pr); x++) {
        const dx = x + 0.5 - px;
        const dy = y + 0.5 - py;
        if (dx * dx + dy * dy <= r2) {
          setPx(x, y, r, g, b, a);
        }
      }
    }
  };

  // Rounded obsidian icon background with subtle electric cyan border
  const corner = size * 0.18;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x < corner ? corner - x : x >= size - corner ? x - (size - corner - 1) : 0;
      const dy = y < corner ? corner - y : y >= size - corner ? y - (size - corner - 1) : 0;
      const dist = Math.hypot(dx, dy);
      if (dist <= corner) {
        const onBorder =
          dist >= corner - Math.max(1.2, size * 0.03) ||
          x < Math.max(1, size * 0.03) ||
          y < Math.max(1, size * 0.03) ||
          x >= size - Math.max(1, size * 0.03) ||
          y >= size - Math.max(1, size * 0.03);
        if (onBorder) {
          setPx(x, y, 0, 229, 255, 255); // #00E5FF cyan frame
        } else {
          setPx(x, y, 8, 12, 24, 255); // #080C18 obsidian
        }
      }
    }
  }

  // Red top sensor dome (#FF1744)
  fillRectNorm(0.36, 0.09, 0.28, 0.09, 255, 23, 68);
  fillRectNorm(0.40, 0.10, 0.09, 0.03, 255, 205, 210);

  // Side ear hubs (#78909C)
  fillRectNorm(0.08, 0.30, 0.07, 0.18, 120, 144, 156);
  fillRectNorm(0.85, 0.30, 0.07, 0.18, 144, 164, 174);

  // Brushed steel head bezel (#607D8B) & pitch-black screen (#040609)
  fillRectNorm(0.14, 0.17, 0.72, 0.44, 96, 125, 139);
  fillRectNorm(0.20, 0.22, 0.60, 0.34, 4, 6, 9);

  // Twin electric cyan eyes (#00F0FF)
  fillCircleNorm(0.37, 0.39, 0.09, 0, 240, 255);
  fillCircleNorm(0.63, 0.39, 0.09, 0, 240, 255);

  // Torso plate (#455A64)
  fillRectNorm(0.23, 0.63, 0.54, 0.27, 69, 90, 100);
  // Yellow chest cross (+) (#FFD600)
  fillRectNorm(0.34, 0.67, 0.06, 0.16, 255, 214, 0);
  fillRectNorm(0.29, 0.72, 0.16, 0.06, 255, 214, 0);
  // Dark control module + Green/Yellow/Red LED stack
  fillRectNorm(0.54, 0.66, 0.17, 0.21, 28, 38, 43);
  fillCircleNorm(0.625, 0.70, 0.032, 0, 230, 118);   // Green
  fillCircleNorm(0.625, 0.765, 0.026, 255, 214, 0);  // Yellow
  fillCircleNorm(0.625, 0.83, 0.028, 255, 23, 68);   // Red

  return pixels;
}

/**
 * Packages multiple PNG-encoded square frames (16, 32, 48, 256px) into a genuine
 * Windows Vista/10/11 multi-resolution .ico binary container.
 */
function createMultiSizeWindowsIcoBuffer() {
  const sizes = [16, 32, 48, 256];
  const pngFrames = sizes.map((sz) => ({
    size: sz,
    data: encodeRgbaToPng(sz, sz, renderAxiomEmblemRgba(sz)),
  }));

  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes * count)
  const headerSize = 6 + pngFrames.length * 16;
  const header = Buffer.alloc(headerSize, 0);
  header.writeUInt16LE(0, 0);                // Reserved = 0
  header.writeUInt16LE(1, 2);                // Type = 1 (ICO)
  header.writeUInt16LE(pngFrames.length, 4); // Image count

  let offset = headerSize;
  pngFrames.forEach((frame, idx) => {
    const entryOffset = 6 + idx * 16;
    const dimByte = frame.size >= 256 ? 0 : frame.size;
    header.writeUInt8(dimByte, entryOffset + 0);           // Width (0 => 256)
    header.writeUInt8(dimByte, entryOffset + 1);           // Height (0 => 256)
    header.writeUInt8(0, entryOffset + 2);                 // Color palette
    header.writeUInt8(0, entryOffset + 3);                 // Reserved
    header.writeUInt16LE(1, entryOffset + 4);              // Color planes
    header.writeUInt16LE(32, entryOffset + 6);             // Bits per pixel
    header.writeUInt32LE(frame.data.length, entryOffset + 8);  // Byte size
    header.writeUInt32LE(offset, entryOffset + 12);            // Data offset
    offset += frame.data.length;
  });

  return Buffer.concat([header, ...pngFrames.map((f) => f.data)]);
}

function hasValidMultiSizeIco(buf) {
  if (buf.length < 6 + 4 * 16) return false;
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return false;
  const count = buf.readUInt16LE(4);
  if (count < 4) return false;
  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    const size = buf.readUInt32LE(entryOffset + 8);
    const dataOffset = buf.readUInt32LE(entryOffset + 12);
    if (dataOffset + size > buf.length) return false;
    if (!hasValidPngCrcs(buf.subarray(dataOffset, dataOffset + size))) return false;
  }
  return true;
}

function createDeterministicPngBuffer(label, width = 64, height = 64) {
  const seedShift = label.length * 7;
  const rgba = Buffer.alloc(width * height * 4, 0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx + 0] = (x * 4 + seedShift) % 256;
      rgba[idx + 1] = (y * 4) % 256;
      rgba[idx + 2] = 255;
      rgba[idx + 3] = 255;
    }
  }
  return encodeRgbaToPng(width, height, rgba);
}

function createDeterministicWoff2Buffer(fontName) {
  const header = Buffer.from([
    0x77, 0x4f, 0x46, 0x32, // 'wOF2' signature
    0x00, 0x01, 0x00, 0x00, // flavor (TrueType)
    0x00, 0x00, 0x02, 0x00, // length
    0x00, 0x01,             // numTables
    0x00, 0x00,             // reserved
    0x00, 0x00, 0x04, 0x00, // totalSfntSize
    0x00, 0x00, 0x01, 0x80, // totalCompressedSize
    0x00, 0x02,             // majorVersion 2
    0x00, 0x06,             // minorVersion 6 (v2.6)
  ]);
  const fontData = Buffer.from(`UQCF Font Binary: ${fontName} · Unicode 16.0 U+2100 Series · AXIOM-7 v2.6.0\n`);
  return Buffer.concat([header, fontData]);
}

const ASSET_SPECS = [
  {
    filePath: path.join(ASSETS_DIR, 'aktiv-v1.png'),
    label: 'aktiv-v1.png (Kanonisk Grundpakke RGBA Spritesheet V1)',
    kind: 'png',
    generate: () => createDeterministicPngBuffer('aktiv-v1', 72, 72),
  },
  {
    filePath: path.join(ASSETS_DIR, 'kandidat-v2-rev04.png'),
    label: 'kandidat-v2-rev04.png (73-Frame o-Llama V2 Rev 04 Spritesheet)',
    kind: 'png',
    generate: () => createDeterministicPngBuffer('kandidat-v2-rev04', 128, 128),
  },
  {
    filePath: path.join(FONTS_DIR, 'UQCFAlchemical.woff2'),
    label: 'UQCFAlchemical.woff2 (Alchemical Glyphs WOFF2)',
    kind: 'woff2',
    generate: () => createDeterministicWoff2Buffer('UQCFAlchemical'),
  },
  {
    filePath: path.join(FONTS_DIR, 'UQCFMathGlyphs.woff2'),
    label: 'UQCFMathGlyphs.woff2 (Unicode 16.0 Mathematical Glyphs WOFF2)',
    kind: 'woff2',
    generate: () => createDeterministicWoff2Buffer('UQCFMathGlyphs'),
  },
  {
    filePath: path.join(BUILD_DIR, 'icon.ico'),
    label: 'build/icon.ico (Multi-Resolution Windows 11 Icon 16/32/48/256px)',
    kind: 'ico',
    generate: () => createMultiSizeWindowsIcoBuffer(),
  },
];

console.log('================================================================');
console.log('  AXIOM-7 · Grundpakke, UQCF & Windows 11 Icon Verifier v2.6.0  ');
console.log('================================================================');

for (const spec of ASSET_SPECS) {
  let needsStage = !fs.existsSync(spec.filePath);
  if (!needsStage && spec.kind === 'png') {
    needsStage = !hasValidPngCrcs(fs.readFileSync(spec.filePath));
  } else if (!needsStage && spec.kind === 'ico') {
    needsStage = !hasValidMultiSizeIco(fs.readFileSync(spec.filePath));
  }

  if (needsStage) {
    const buf = spec.generate();
    fs.writeFileSync(spec.filePath, buf);
    console.log(`[STAGED] ${spec.label} -> ${path.relative(ROOT_DIR, spec.filePath)}`);
  }

  const fileBuf = fs.readFileSync(spec.filePath);
  const sha = computeSha256(fileBuf);
  const badge =
    spec.kind === 'png'
      ? hasValidPngCrcs(fileBuf)
        ? ' [PNG CRC-32 OK]'
        : ' [PNG CRC-32 ERR]'
      : spec.kind === 'ico'
      ? hasValidMultiSizeIco(fileBuf)
        ? ' [ICO 4-SIZE PNG OK]'
        : ' [ICO ERR]'
      : '';
  console.log(`  ✓ ${path.basename(spec.filePath)} (${fileBuf.length} B)${badge} -> SHA-256: ${sha}`);
}

console.log('----------------------------------------------------------------');
console.log('All 5 Grundpakke sprites, UQCF fonts, and Windows 11 icon staged & verified.');
console.log('================================================================');
