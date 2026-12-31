import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routePresentation, readJsonStripBom } from '../skills/ppt-router/scripts/route_eval.mjs';
import os from 'node:os';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVALS = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'evals', 'evals.json'), 'utf8')).evals;

const MOCK_FULL_PROBE = {
  skills: [
    { name: 'pptx', path: '/skills/pptx' },
    { name: 'ppt-master', path: '/skills/ppt-master' },
    { name: 'academic-pptx-skill', path: '/skills/academic-pptx-skill' },
    { name: 'slide-skill', path: '/skills/slide-skill' },
    { name: 'slidev', path: '/skills/slidev' },
    { name: 'frontend-slides', path: '/skills/frontend-slides' },
    { name: 'visual-explainer', path: '/skills/visual-explainer' },
    { name: 'chart-visualization', path: '/skills/chart-visualization' },
    { name: 'diagram-design', path: '/skills/diagram-design' }
  ],
  runtimes: {
    node: { found: true },
    npx: { found: true },
    python: { found: true },
    git: { found: true },
    ffmpeg: { found: true }
  },
  renderers: {
    soffice: { found: false },
    pdftoppm: { found: false },
    marp: { found: false },
    slidev: { found: false }
  },
  saas_env: {
    GAMMA_API_KEY: false,
    CANVA_ACCESS_TOKEN: false
  },
  capabilities: {
    shell: true,
    pptx_pixel_qa: false,
    image_tool: true
  }
};

test('all T1-T9 benchmark eval cases route to expected pipelines', () => {
  for (const tc of EVALS) {
    const res = routePresentation(tc.constraints, MOCK_FULL_PROBE);
    if (tc.id === 'T6') {
      assert.equal(res.status, tc.expected_when_no_credentials.status, 'T6 should degrade without Gamma key');
      assert.equal(res.degradation_mode, tc.expected_when_no_credentials.degradation_mode);
      assert.equal(res.fallback_l3, tc.expected_when_no_credentials.fallback_l3);
      continue;
    }

    assert.equal(res.status, tc.expected.status, `${tc.id} status mismatch`);
    if (res.status === 'needs_clarification') {
      assert.equal(res.pipeline, null);
      assert.ok(res.clarifying_question.length > 10);
      continue;
    }

    // Strictly single L3 renderer
    assert.equal(typeof res.pipeline.l3, 'string', `${tc.id} must choose strictly one L3 renderer`);

    if (tc.expected.l3) {
      assert.ok(tc.expected.l3.includes(res.pipeline.l3), `${tc.id} selected ${res.pipeline.l3}, expected one of ${tc.expected.l3}`);
    }
    if (tc.expected.preferred_l3) {
      assert.equal(res.pipeline.l3, tc.expected.preferred_l3, `${tc.id} expected preferred L3`);
    }
    if (tc.expected.must_not_l3) {
      assert.equal(tc.expected.must_not_l3.includes(res.pipeline.l3), false, `${tc.id} chose forbidden L3 ${res.pipeline.l3}`);
    }
    if (tc.expected.l1) {
      for (const item of tc.expected.l1) {
        assert.ok(res.pipeline.l1.includes(item), `${tc.id} missing L1 ${item}`);
      }
    }
    if (tc.expected.l2_includes) {
      for (const item of tc.expected.l2_includes) {
        assert.ok(res.pipeline.l2.includes(item), `${tc.id} missing L2 ${item}`);
      }
    }
    if (tc.expected.l4) {
      assert.equal(res.pipeline.l4, tc.expected.l4, `${tc.id} L4 mismatch`);
    }
  }
});

test('routePresentation warns when pptx_pixel_qa is missing and when primary runtime is absent', () => {
  const noPythonProbe = {
    ...MOCK_FULL_PROBE,
    runtimes: { ...MOCK_FULL_PROBE.runtimes, python: { found: false, is_stub: true } }
  };
  const res = routePresentation({ editable_pptx: true, audience: 'business' }, noPythonProbe);
  assert.equal(res.availability.pptx.status, 'runtime_missing');
  assert.ok(res.warnings.some((w) => w.includes('soffice/pdftoppm')));
  assert.ok(res.warnings.some((w) => w.includes('missing runtime(s): python')));
});

test('readJsonStripBom parses Windows PowerShell UTF-8 BOM JSON files cleanly', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-bom-'));
  try {
    const file = path.join(tmp, 'bom.json');
    fs.writeFileSync(file, '\uFEFF{"editable_pptx":true,"audience":"business"}', 'utf8');
    const parsed = readJsonStripBom(file);
    assert.equal(parsed.editable_pptx, true);
    assert.equal(parsed.audience, 'business');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
