import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { runPptxStaticQa } from '../skills/ppt-router/scripts/pptx_static_qa.mjs';

// Minimal stored/deflated ZIP builder for deterministic .pptx QA testing
function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, content, compress = true] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const method = compress ? 8 : 0;
    const dataBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, dataBuf);
    cdParts.push(cd);
    offset += local.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const PRES_XML = '<p:presentation><p:sldSz cx="12192000" cy="6858000"/></p:presentation>';

test('runPptxStaticQa passes valid slide and catches out_of_bounds, negative coords, placeholder, and overflow', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-qa-'));
  try {
    const cleanPptx = path.join(tmp, 'clean.pptx');
    const cleanSlide = `
      <p:sld><p:cSld><p:spTree>
        <p:sp>
          <p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="6000000" cy="1200000"/></a:xfrm></p:spPr>
          <p:txBody><a:p><a:r><a:rPr sz="2400"/><a:t>Q3 Summary</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:spTree></p:cSld></p:sld>
    `;
    fs.writeFileSync(cleanPptx, buildZip([['ppt/presentation.xml', PRES_XML, false], ['ppt/slides/slide1.xml', cleanSlide, true]]));
    const cleanReport = runPptxStaticQa(cleanPptx);
    assert.equal(cleanReport.passed, true);
    assert.equal(cleanReport.slide_count, 1);
    assert.equal(cleanReport.issues.length, 0);

    const brokenPptx = path.join(tmp, 'broken.pptx');
    const longText = '超长文本内容溢出测试'.repeat(30);
    const brokenSlide = `
      <p:sld><p:cSld><p:spTree>
        <p:sp>
          <p:spPr><a:xfrm><a:off x="-50000" y="100000"/><a:ext cx="2000000" cy="500000"/></a:xfrm></p:spPr>
          <p:txBody><a:p><a:r><a:rPr sz="1800"/><a:t>Click to add title</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:sp>
          <p:spPr><a:xfrm><a:off x="10000000" y="500000"/><a:ext cx="3000000" cy="600000"/></a:xfrm></p:spPr>
          <p:txBody><a:p><a:r><a:rPr sz="2000"/><a:t>${longText}</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:spTree></p:cSld></p:sld>
    `;
    fs.writeFileSync(brokenPptx, buildZip([['ppt/presentation.xml', PRES_XML], ['ppt/slides/slide1.xml', brokenSlide]]));
    const brokenReport = runPptxStaticQa(brokenPptx);
    assert.equal(brokenReport.passed, false);
    const types = new Set(brokenReport.issues.map((i) => i.type));
    assert.ok(types.has('negative_coordinates'));
    assert.ok(types.has('out_of_bounds'));
    assert.ok(types.has('unfilled_placeholder'));
    assert.ok(types.has('text_density_overflow_risk'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
