#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routePresentation, readJsonStripBom } from '../skills/ppt-router/scripts/route_eval.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_EVALS_PATH = path.join(REPO_ROOT, 'evals', 'evals.json');

export const PROBE_PROFILES = {
  full_local: {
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
    renderers: { soffice: { found: false }, pdftoppm: { found: false }, marp: { found: false }, slidev: { found: false } },
    saas_env: { GAMMA_API_KEY: false, CANVA_ACCESS_TOKEN: false },
    capabilities: { shell: true, pptx_pixel_qa: false, host_caps_provided: true, browser: false, image_tool: true, mcp_saas: [] }
  },
  no_python: {
    skills: [{ name: 'pptx', path: '/skills/pptx', inferred_roles: [] }],
    runtimes: { node: { found: true }, npx: { found: true }, python: { found: false, is_stub: true } },
    renderers: { soffice: { found: false }, pdftoppm: { found: false } },
    saas_env: { GAMMA_API_KEY: false, CANVA_ACCESS_TOKEN: false },
    capabilities: { shell: true, pptx_pixel_qa: false, host_caps_provided: true, browser: false, image_tool: false, mcp_saas: [] }
  },
  dynamic_custom_skills: {
    skills: [
      { name: 'pptx', path: '/skills/pptx', inferred_roles: [] },
      { name: 'scientific-slides', path: '/ext/scientific-slides', inferred_roles: ['l1_academic'] },
      { name: 'drawio', path: '/ext/drawio', inferred_roles: ['l2_diagrams'] }
    ],
    runtimes: { node: { found: true }, npx: { found: true }, python: { found: true } },
    renderers: { soffice: { found: false }, pdftoppm: { found: false } },
    saas_env: { GAMMA_API_KEY: false, CANVA_ACCESS_TOKEN: false },
    capabilities: { shell: true, pptx_pixel_qa: false, host_caps_provided: true, browser: false, image_tool: false, mcp_saas: [] }
  }
};

export function evaluateOutcome(tc, actual) {
  const failures = [];
  const exp = tc.expected || tc.expected_when_no_credentials;
  if (!exp) return { id: tc.id, passed: true, failures: [] };

  if (actual.status !== exp.status) {
    failures.push(`status: expected "${exp.status}", got "${actual.status}"`);
  }

  if (exp.degradation_mode && actual.degradation_mode !== exp.degradation_mode) {
    failures.push(`degradation_mode: expected "${exp.degradation_mode}", got "${actual.degradation_mode}"`);
  }
  if (exp.fallback_l3 && actual.fallback_l3 !== exp.fallback_l3) {
    failures.push(`fallback_l3: expected "${exp.fallback_l3}", got "${actual.fallback_l3}"`);
  }

  const pipe = actual.pipeline;
  if (exp.status === 'needs_clarification' || exp.status === 'conflict') {
    if (pipe !== null && pipe !== undefined) {
      failures.push(`pipeline: expected null for status ${exp.status}`);
    }
    return { id: tc.id, passed: failures.length === 0, failures };
  }

  if (!pipe) {
    failures.push('missing pipeline object');
    return { id: tc.id, passed: false, failures };
  }

  if (exp.l3 && !exp.l3.includes(pipe.l3)) {
    failures.push(`l3: expected one of [${exp.l3.join(', ')}], got "${pipe.l3}"`);
  }
  if (exp.preferred_l3 && pipe.l3 !== exp.preferred_l3) {
    failures.push(`preferred_l3: expected "${exp.preferred_l3}", got "${pipe.l3}"`);
  }
  if (exp.must_not_l3 && exp.must_not_l3.includes(pipe.l3)) {
    failures.push(`must_not_l3: forbidden "${pipe.l3}" was selected`);
  }
  if (exp.l1) {
    for (const reqL1 of exp.l1) {
      if (!(pipe.l1 || []).includes(reqL1)) {
        failures.push(`l1: missing "${reqL1}"`);
      }
    }
  }
  if (exp.l2_includes) {
    for (const reqL2 of exp.l2_includes) {
      if (!(pipe.l2 || []).includes(reqL2)) {
        failures.push(`l2: missing "${reqL2}"`);
      }
    }
  }
  if (exp.l2_any_of && exp.l2_any_of.length > 0) {
    const hasAny = exp.l2_any_of.some((cand) => (pipe.l2 || []).includes(cand));
    if (!hasAny) {
      failures.push(`l2: expected at least one of [${exp.l2_any_of.join(', ')}], got [${(pipe.l2 || []).join(', ')}]`);
    }
  }
  if (exp.l4 && pipe.l4 !== exp.l4) {
    failures.push(`l4: expected "${exp.l4}", got "${pipe.l4}"`);
  }

  return { id: tc.id, passed: failures.length === 0, failures };
}

export function runEvalSuite({ evalsPath = DEFAULT_EVALS_PATH, mode = 'deterministic', predictions = null } = {}) {
  const suite = readJsonStripBom(evalsPath);
  const predMap = new Map((predictions || []).map((p) => [p.id, p]));
  const results = [];

  for (const tc of suite.evals) {
    const probe = PROBE_PROFILES[tc.probe_profile || 'full_local'];
    let actual;
    if (mode === 'judge') {
      const pred = predMap.get(tc.id);
      if (!pred) {
        results.push({ id: tc.id, passed: false, failures: ['missing LLM prediction entry'] });
        continue;
      }
      // If prediction supplies extracted constraints, route through routePresentation;
      // if prediction supplies direct status/pipeline, evaluate directly.
      actual = pred.pipeline || pred.status ? pred : routePresentation(pred.constraints || {}, probe);
    } else {
      actual = routePresentation(tc.constraints, probe);
    }
    results.push(evaluateOutcome(tc, actual));
  }

  const passedCount = results.filter((r) => r.passed).length;
  return {
    mode,
    total: results.length,
    passed: passedCount,
    failed: results.length - passedCount,
    accuracy: Number((passedCount / Math.max(1, results.length)).toFixed(4)),
    results
  };
}

function parseArgs(argv) {
  const opts = { mode: 'deterministic', predictionsPath: null, evalsPath: DEFAULT_EVALS_PATH };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--mode' && argv[i + 1]) {
      opts.mode = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--predictions' && argv[i + 1]) {
      opts.predictionsPath = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--evals' && argv[i + 1]) {
      opts.evalsPath = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const predictions = opts.predictionsPath ? readJsonStripBom(opts.predictionsPath) : null;
  const summary = runEvalSuite({ evalsPath: opts.evalsPath, mode: opts.mode, predictions });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exit(summary.failed === 0 ? 0 : 1);
}
