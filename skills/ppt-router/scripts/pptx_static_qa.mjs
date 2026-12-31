#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const PLACEHOLDER_REGEX = /^(?:click to add (?:title|subtitle|text)|单击此处添加(?:标题|副标题|文本))$/i;

// Minimal zero-dependency ZIP central-directory reader supporting stored (0) and deflated (8) entries.
export function readZipEntries(buffer) {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid PPTX/ZIP: End of Central Directory record not found');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid PPTX/ZIP central directory header');
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + fileNameLen);

    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid local file header for ${name}`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buffer.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (method === 0) {
      data = Buffer.from(rawSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }

    entries.set(name, data);
    cursor += 46 + fileNameLen + extraLen + commentLen;
  }
  return entries;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTextRuns(xmlBlock) {
  const runs = [];
  const regex = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
  let m;
  while ((m = regex.exec(xmlBlock)) !== null) {
    runs.push(decodeXmlEntities(m[1]));
  }
  return runs.join('');
}

function estimateOverflowRisk(text, widthEmu, heightEmu, fontSizePt) {
  if (!text || widthEmu <= 0 || heightEmu <= 0) return null;
  const widthPt = widthEmu / 12700;
  const heightPt = heightEmu / 12700;
  const pt = fontSizePt || 18;
  // CJK characters occupy ~1.0x font width; Latin ~0.55x. Use conservative 0.72 average.
  const charsPerLine = Math.max(1, Math.floor((widthPt - 12) / (pt * 0.72)));
  const maxLines = Math.max(1, Math.floor((heightPt - 8) / (pt * 1.25)));
  const capacity = charsPerLine * maxLines;
  if (text.length > capacity * 1.15) {
    return {
      text_length: text.length,
      estimated_capacity: capacity,
      font_pt: pt
    };
  }
  return null;
}

export function runPptxStaticQa(pptxPath) {
  const resolved = path.resolve(pptxPath);
  const buffer = fs.readFileSync(resolved);
  const entries = readZipEntries(buffer);

  // Default 16:9 widescreen slide size in EMU
  let slideWidth = 12192000;
  let slideHeight = 6858000;
  const presXml = entries.get('ppt/presentation.xml')?.toString('utf8');
  if (presXml) {
    const sldSzMatch = presXml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    if (sldSzMatch) {
      slideWidth = Number(sldSzMatch[1]);
      slideHeight = Number(sldSzMatch[2]);
    }
  }

  const slideNames = Array.from(entries.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/)[1]);
      const nb = Number(b.match(/slide(\d+)\.xml/)[1]);
      return na - nb;
    });

  const issues = [];
  if (slideNames.length === 0) {
    issues.push({ slide: 0, severity: 'error', type: 'no_slides', message: 'No slides found in ppt/slides/' });
  }

  const TOLERANCE = 2000;
  for (const slideName of slideNames) {
    const slideNum = Number(slideName.match(/slide(\d+)\.xml/)[1]);
    const xml = entries.get(slideName).toString('utf8');

    const shapeRegex = /<p:(?:sp|pic)\b[\s\S]*?<\/p:(?:sp|pic)>/g;
    let shapeMatch;
    let shapeIndex = 0;
    while ((shapeMatch = shapeRegex.exec(xml)) !== null) {
      shapeIndex += 1;
      const block = shapeMatch[0];
      const offMatch = block.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
      const extMatch = block.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);

      let x = null;
      let y = null;
      let cx = null;
      let cy = null;
      if (offMatch && extMatch) {
        x = Number(offMatch[1]);
        y = Number(offMatch[2]);
        cx = Number(extMatch[1]);
        cy = Number(extMatch[2]);

        if (x < -TOLERANCE || y < -TOLERANCE) {
          issues.push({
            slide: slideNum,
            shape: shapeIndex,
            severity: 'error',
            type: 'negative_coordinates',
            message: `Shape starts outside canvas (x=${x}, y=${y})`
          });
        }
        if (x + cx > slideWidth + TOLERANCE || y + cy > slideHeight + TOLERANCE) {
          issues.push({
            slide: slideNum,
            shape: shapeIndex,
            severity: 'error',
            type: 'out_of_bounds',
            message: `Shape exceeds slide bounds (${x + cx}x${y + cy} > ${slideWidth}x${slideHeight})`
          });
        }
      }

      const text = extractTextRuns(block).trim();
      if (PLACEHOLDER_REGEX.test(text)) {
        issues.push({
          slide: slideNum,
          shape: shapeIndex,
          severity: 'warning',
          type: 'unfilled_placeholder',
          message: `Unfilled placeholder text detected: "${text}"`
        });
      }

      if (text && cx !== null && cy !== null) {
        const szMatch = block.match(/<a:rPr\b[^>]*\bsz="(\d+)"/);
        const fontPt = szMatch ? Number(szMatch[1]) / 100 : 18;
        const overflow = estimateOverflowRisk(text, cx, cy, fontPt);
        if (overflow) {
          issues.push({
            slide: slideNum,
            shape: shapeIndex,
            severity: 'warning',
            type: 'text_density_overflow_risk',
            message: `Text length (${overflow.text_length}) exceeds estimated box capacity (~${overflow.estimated_capacity} chars at ${overflow.font_pt}pt)`
          });
        }
      }
    }
  }

  return {
    file: resolved,
    slide_count: slideNames.length,
    slide_size_emu: { cx: slideWidth, cy: slideHeight },
    passed: !issues.some((i) => i.severity === 'error'),
    issues
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const target = process.argv[2];
  if (!target) {
    process.stderr.write('Usage: node pptx_static_qa.mjs <deck.pptx>\n');
    process.exit(2);
  }
  const report = runPptxStaticQa(target);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.passed ? 0 : 1);
}
