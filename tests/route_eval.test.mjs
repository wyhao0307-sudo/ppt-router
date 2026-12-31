import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routePresentation, readJsonStripBom } from '../skills/ppt-router/scripts/route_eval.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVALS = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'evals', 'evals.json'), 'utf8')).evals;

const MOCK_FULL_PROBE = {
  skills: [
    { name: 'pptx', path: '/skills/pptx', inferred_roles: [] },
    { name: 'ppt-master', path: '/skills/ppt-master', inferred_roles: [] },
    { name: 'academic-pptx-skill', path: '/skills/academic-pptx-skill', inferred_roles: ['l1_academic'] },
    { name: 'slide-skill', path: '/skills/slide-skill', inferred_roles: ['l1_density'] },
    { name: 'slidev', path: '/skills/slidev', inferred_roles: ['l3_code_slides'] },
    { name: 'frontend-slides', path: '/skills/frontend-slides', inferred_roles: ['l3_html_pitch'] },
    { name: 'visual-explainer', path: '/skills/visual-explainer', inferred_roles: ['l3_explainer'] },
    { name: 'chart-visualization', path: '/skills/chart-visualization', inferred_roles: ['l2_charts'] },
    { name: 'diagram-design', path: '/skills/diagram-design', inferred_roles: ['l2_diagrams'] }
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
    host_caps_provided: true,
    browser: false,
    image_tool: true,
    mcp_saas: []
  }
};

test('all T1-T9 benchmark eval cases route to expected pipelines', () => {
  for (const tc of EVALS.filter((e) => Number(e.id.slice(1)) <= 9)) {
    const res = routePresentation(tc.constraints, MOCK_FULL_PROBE);
    if (tc.id === 'T6') {
      assert.equal(res.status, tc.expected_when_no_credentials.status, 'T6 should degrade without Gamma key');
      assert.equal(res.degradation_mode, tc.expected_when_no_credentials.degradation_mode);
      assert.equal(res.fallback_l3, tc.expected_when_no_credentials.fallback_l3);
      continue;
    }

    assert.equal(res.status, tc.expected.status, `${tc.id} status mismatch`);
    if (res.status === 'needs_clarification' || res.status === 'conflict') {
      assert.equal(res.pipeline, null);
      continue;
    }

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

test('routePresentation picks ready non-python fallback when python is missing (never broken ppt-master)', () => {
  const noPythonProbe = {
    ...MOCK_FULL_PROBE,
    runtimes: { ...MOCK_FULL_PROBE.runtimes, python: { found: false, is_stub: true } }
  };
  const res = routePresentation({ editable_pptx: true, audience: 'business' }, noPythonProbe);
  assert.equal(res.availability.pptx.status, 'runtime_missing');
  assert.equal(res.fallback_l3, 'marp-cli');
  assert.equal(res.availability['marp-cli'].status, 'ready');
  assert.ok(res.warnings.some((w) => w.includes('Ready fallback: "marp-cli"')));
});

test('routePresentation catches conflict when editable_pptx=true AND install_tolerance=none', () => {
  const res = routePresentation({ editable_pptx: true, install_tolerance: 'none' }, MOCK_FULL_PROBE);
  assert.equal(res.status, 'conflict');
  assert.equal(res.pipeline, null);
  assert.equal(res.fallback_l3, 'fallback-html');
  assert.equal(res.resolution_options.length, 2);
});

test('routePresentation aligns OR clarification gate when either editable_pptx or audience is null', () => {
  const missingFormat = routePresentation({ audience: 'business' }, MOCK_FULL_PROBE);
  assert.equal(missingFormat.status, 'needs_clarification');
  assert.deepEqual(missingFormat.missing_constraints, ['editable_pptx']);

  const missingAudience = routePresentation({ editable_pptx: false }, MOCK_FULL_PROBE);
  assert.equal(missingAudience.status, 'needs_clarification');
  assert.deepEqual(missingAudience.missing_constraints, ['audience']);
});

test('routePresentation discovers dynamic local skills (scientific-slides, drawio) and degrades cleanly on fresh public-only machines', () => {
  const customProbe = {
    ...MOCK_FULL_PROBE,
    skills: [
      { name: 'pptx', path: '/skills/pptx', inferred_roles: [] },
      { name: 'scientific-slides', path: '/ext/scientific-slides', inferred_roles: ['l1_academic'] },
      { name: 'drawio', path: '/ext/drawio', inferred_roles: ['l2_diagrams'] }
    ]
  };
  const customRes = routePresentation(
    { editable_pptx: true, audience: 'academic', needs_diagrams: true },
    customProbe
  );
  assert.deepEqual(customRes.pipeline.l1, ['scientific-slides']);
  assert.deepEqual(customRes.pipeline.l2, ['drawio']);

  // Fresh stranger machine with only Node and no private office-skills
  const freshMachineProbe = {
    ...MOCK_FULL_PROBE,
    skills: []
  };
  const pitchRes = routePresentation({ editable_pptx: false, audience: 'pitch' }, freshMachineProbe);
  assert.equal(pitchRes.pipeline.l3, 'marp-cli');
  assert.equal(pitchRes.availability['marp-cli'].status, 'ready');
});

test('routePresentation respects host_caps browser/mcp_saas for Gamma', () => {
  const browserHostProbe = {
    ...MOCK_FULL_PROBE,
    capabilities: { ...MOCK_FULL_PROBE.capabilities, browser: true }
  };
  const res = routePresentation({ explicit_tool: 'gamma' }, browserHostProbe);
  assert.equal(res.status, 'routed');
  assert.equal(res.pipeline.l3, 'gamma');
  assert.equal(res.availability.gamma.status, 'ready');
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
