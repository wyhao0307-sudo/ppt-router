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

function extractParagraphs(xmlBlock) {
  const paragraphs = [];
  const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let pm;
  while ((pm = pRegex.exec(xmlBlock)) !== null) {
    const pBody = pm[1];
    const runs = [];
    const rRegex = /<a:r\b[^>]*>([\s\S]*?)<\/a:r>/g;
    let rm;
    while ((rm = rRegex.exec(pBody)) !== null) {
      const rBody = rm[1];
      const szMatch = rBody.match(/<a:rPr\b[^>]*\bsz="(\d+)"/);
      const fontPt = szMatch ? Number(szMatch[1]) / 100 : null;
      const tRegex = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
      let tm;
      while ((tm = tRegex.exec(rBody)) !== null) {
        runs.push({ text: decodeXmlEntities(tm[1]), fontPt });
      }
    }
    if (runs.length === 0) {
      // Fallback for <a:t> directly inside <a:p> or <a:fld>
      const tRegex = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
      let tm;
      while ((tm = tRegex.exec(pBody)) !== null) {
        runs.push({ text: decodeXmlEntities(tm[1]), fontPt: null });
      }
    }
    const text = runs.map((r) => r.text).join('');
    if (text) {
      paragraphs.push({ text, runs });
    }
  }
  return paragraphs;
}

function estimateWeightedWidthPt(runs, defaultPt = 18) {
  let widthPt = 0;
  let maxPt = 0;
  for (const r of runs) {
    const pt = r.fontPt || defaultPt;
    if (pt > maxPt) maxPt = pt;
    for (const ch of r.text) {
      const isCjk = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch);
      widthPt += pt * (isCjk ? 1.0 : 0.55);
    }
  }
  return { widthPt, maxPt: maxPt || defaultPt };
}

function estimateOverflowRisk(paragraphs, widthEmu, heightEmu) {
  if (!paragraphs.length || widthEmu <= 0 || heightEmu <= 0) return null;
  const usableWidthPt = Math.max(12, widthEmu / 12700 - 12);
  const usableHeightPt = Math.max(12, heightEmu / 12700 - 8);

  let totalHeightPt = 0;
  let totalChars = 0;
  for (const p of paragraphs) {
    totalChars += p.text.length;
    const { widthPt, maxPt } = estimateWeightedWidthPt(p.runs, 18);
    const lines = Math.max(1, Math.ceil(widthPt / usableWidthPt));
    totalHeightPt += lines * maxPt * 1.25;
  }

  if (totalHeightPt > usableHeightPt * 1.15) {
    return {
      text_length: totalChars,
      estimated_height_pt: Math.round(totalHeightPt),
      box_height_pt: Math.round(usableHeightPt)
    };
  }
  return null;
}

function parseTransform(xmlFragment) {
  const offMatch = xmlFragment.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
  const extMatch = xmlFragment.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (!offMatch || !extMatch) return null;
  return {
    x: Number(offMatch[1]),
    y: Number(offMatch[2]),
    cx: Number(extMatch[1]),
    cy: Number(extMatch[2])
  };
}

function parseGroupTransform(grpXml) {
  const prMatch = grpXml.match(/<p:grpSpPr\b[\s\S]*?<\/p:grpSpPr>/);
  if (!prMatch) return null;
  const outer = parseTransform(prMatch[0]);
  const chOffMatch = prMatch[0].match(/<a:chOff\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
  const chExtMatch = prMatch[0].match(/<a:chExt\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (!outer || !chOffMatch || !chExtMatch) return { outer, ch: null };
  return {
    outer,
    ch: {
      x: Number(chOffMatch[1]),
      y: Number(chOffMatch[2]),
      cx: Number(chExtMatch[1]),
      cy: Number(chExtMatch[2])
    }
  };
}

function mapGroupCoords(childBox, grp) {
  if (!childBox || !grp?.outer || !grp?.ch || grp.ch.cx === 0 || grp.ch.cy === 0) return null;
  const scaleX = grp.outer.cx / grp.ch.cx;
  const scaleY = grp.outer.cy / grp.ch.cy;
  return {
    x: Math.round(grp.outer.x + (childBox.x - grp.ch.x) * scaleX),
    y: Math.round(grp.outer.y + (childBox.y - grp.ch.y) * scaleY),
    cx: Math.round(childBox.cx * scaleX),
    cy: Math.round(childBox.cy * scaleY)
  };
}

function findMatchingTagEnd(xml, openTagStart, tagName) {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let depth = 0;
  let pos = openTagStart;
  while (pos < xml.length) {
    const nextOpen = xml.indexOf(openToken, pos);
    const nextClose = xml.indexOf(closeToken, pos);
    if (nextClose === -1) return -1;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      const charAfter = xml[nextOpen + openToken.length];
      if (charAfter === ' ' || charAfter === '>' || charAfter === '/') {
        depth += 1;
      }
      pos = nextOpen + openToken.length;
    } else {
      depth -= 1;
      pos = nextClose + closeToken.length;
      if (depth <= 0) return pos;
    }
  }
  return -1;
}

function extractTopLevelNodes(spTreeXml) {
  const nodes = [];
  const openMatch = spTreeXml.match(/<p:spTree\b[^>]*>/);
  let cursor = openMatch ? openMatch.index + openMatch[0].length : 0;

  while (cursor < spTreeXml.length) {
    const rest = spTreeXml.slice(cursor);
    const nextTag = rest.match(/<p:(grpSp|sp|pic|graphicFrame)\b/);
    if (!nextTag) break;
    const tagName = `p:${nextTag[1]}`;
    const absStart = cursor + nextTag.index;
    const absEnd = findMatchingTagEnd(spTreeXml, absStart, tagName);
    if (absEnd === -1) break;
    nodes.push({ kind: nextTag[1], xml: spTreeXml.slice(absStart, absEnd) });
    cursor = absEnd;
  }
  return nodes;
}

function checkBounds(box, slideWidth, slideHeight, slideNum, shapeLabel, issues) {
  if (!box) return;
  const TOLERANCE = 2000;
  if (box.x < -TOLERANCE || box.y < -TOLERANCE) {
    issues.push({
      slide: slideNum,
      shape: shapeLabel,
      severity: 'error',
      type: 'negative_coordinates',
      message: `Shape starts outside canvas (x=${box.x}, y=${box.y})`
    });
  }
  if (box.x + box.cx > slideWidth + TOLERANCE || box.y + box.cy > slideHeight + TOLERANCE) {
    issues.push({
      slide: slideNum,
      shape: shapeLabel,
      severity: 'error',
      type: 'out_of_bounds',
      message: `Shape exceeds slide bounds (${box.x + box.cx}x${box.y + box.cy} > ${slideWidth}x${slideHeight})`
    });
  }
}

function detectTextOverlaps(textBoxes, slideNum, issues) {
  const MIN_OVERLAP_EMU = 100000; // ~0.11 inch to ignore hairline border touches
  for (let i = 0; i < textBoxes.length; i += 1) {
    for (let j = i + 1; j < textBoxes.length; j += 1) {
      const a = textBoxes[i];
      const b = textBoxes[j];
      const ox = Math.min(a.box.x + a.box.cx, b.box.x + b.box.cx) - Math.max(a.box.x, b.box.x);
      const oy = Math.min(a.box.y + a.box.cy, b.box.y + b.box.cy) - Math.max(a.box.y, b.box.y);
      if (ox > MIN_OVERLAP_EMU && oy > MIN_OVERLAP_EMU) {
        issues.push({
          slide: slideNum,
          shape: `${a.label} & ${b.label}`,
          severity: 'warning',
          type: 'text_box_overlap',
          message: `Text-bearing shapes overlap (${Math.round(ox / 12700)}pt x ${Math.round(oy / 12700)}pt)`
        });
      }
    }
  }
}

export function runPptxStaticQa(pptxPath) {
  const resolved = path.resolve(pptxPath);
  const buffer = fs.readFileSync(resolved);
  const entries = readZipEntries(buffer);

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

  for (const slideName of slideNames) {
    const slideNum = Number(slideName.match(/slide(\d+)\.xml/)[1]);
    const xml = entries.get(slideName).toString('utf8');
    const nodes = extractTopLevelNodes(xml);
    const textBoxes = [];
    let shapeCounter = 0;

    function inspectLeaf(kind, block, mappedBox = null, labelPrefix = '') {
      shapeCounter += 1;
      const label = `${labelPrefix}${kind}#${shapeCounter}`;
      const box = mappedBox || parseTransform(block);
      checkBounds(box, slideWidth, slideHeight, slideNum, label, issues);

      if (kind === 'sp') {
        const paragraphs = extractParagraphs(block);
        const fullText = paragraphs.map((p) => p.text).join('\n').trim();
        if (PLACEHOLDER_REGEX.test(fullText)) {
          issues.push({
            slide: slideNum,
            shape: label,
            severity: 'warning',
            type: 'unfilled_placeholder',
            message: `Unfilled placeholder text detected: "${fullText}"`
          });
        }
        if (fullText && box) {
          textBoxes.push({ label, box });
          const overflow = estimateOverflowRisk(paragraphs, box.cx, box.cy);
          if (overflow) {
            issues.push({
              slide: slideNum,
              shape: label,
              severity: 'warning',
              type: 'text_density_overflow_risk',
              message: `Paragraph layout (~${overflow.estimated_height_pt}pt) exceeds box height (${overflow.box_height_pt}pt) for ${overflow.text_length} chars`
            });
          }
        }
      }
    }

    for (const node of nodes) {
      if (node.kind === 'grpSp') {
        const grp = parseGroupTransform(node.xml);
        if (grp?.outer) {
          checkBounds(grp.outer, slideWidth, slideHeight, slideNum, 'grpSp', issues);
        }
        const childRegex = /<p:(sp|pic)\b[\s\S]*?<\/p:(?:sp|pic)>/g;
        let cm;
        while ((cm = childRegex.exec(node.xml)) !== null) {
          const rawChildBox = parseTransform(cm[0]);
          const mapped = grp?.ch ? mapGroupCoords(rawChildBox, grp) : null;
          inspectLeaf(cm[1], cm[0], mapped, 'grp/');
        }
      } else {
        inspectLeaf(node.kind, node.xml);
      }
    }

    detectTextOverlaps(textBoxes, slideNum, issues);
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
