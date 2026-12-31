#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeEnvironment } from './probe_env.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG_PATH = path.resolve(SCRIPT_DIR, '..', 'references', 'catalog.json');

export function readJsonStripBom(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

export function loadCatalog(catalogPath = DEFAULT_CATALOG_PATH) {
  return readJsonStripBom(catalogPath);
}

function checkAvailability(id, catalogMap, probe) {
  const entry = catalogMap.get(id);
  if (!entry) return { id, status: 'unknown', missing_runtimes: [] };

  const installedNames = new Set((probe.skills || []).map((s) => s.name));
  const runtimes = probe.runtimes || {};
  const renderers = probe.renderers || {};

  const missingRuntimes = [];
  for (const rt of entry.requirements?.runtimes || []) {
    if (!runtimes[rt]?.found) {
      missingRuntimes.push(rt);
    }
  }

  if (entry.kind === 'builtin-script') {
    return {
      id,
      status: missingRuntimes.length === 0 ? 'ready' : 'runtime_missing',
      missing_runtimes: missingRuntimes
    };
  }

  if (entry.kind === 'cli') {
    const cliFound = Boolean(renderers[id.replace('-cli', '')]?.found);
    return {
      id,
      status: cliFound || missingRuntimes.length === 0 ? 'ready' : 'runtime_missing',
      missing_runtimes: missingRuntimes
    };
  }

  if (entry.kind === 'saas') {
    const hasKey = (entry.requirements?.env_vars || []).some((v) => Boolean(probe.saas_env?.[v]));
    const hasBrowser = Boolean(probe.capabilities?.browser || probe.capabilities?.mcp_saas?.includes(id));
    return {
      id,
      status: hasKey || hasBrowser ? 'ready' : 'credentials_missing',
      missing_runtimes: []
    };
  }

  if (entry.kind === 'subagent-or-tool') {
    const hasTool = Boolean(probe.capabilities?.image_tool);
    return {
      id,
      status: hasTool ? 'optional_host_tool' : 'host_tool_unavailable',
      missing_runtimes: []
    };
  }

  const skillInstalled = installedNames.has(entry.skill_name || id);
  if (skillInstalled && missingRuntimes.length === 0) {
    return { id, status: 'ready', missing_runtimes: [] };
  }
  if (skillInstalled && missingRuntimes.length > 0) {
    return { id, status: 'runtime_missing', missing_runtimes: missingRuntimes };
  }
  return {
    id,
    status: entry.allowlisted ? 'allowlisted_install_required' : 'non_allowlisted_manual_only',
    missing_runtimes: missingRuntimes
  };
}

function buildL2(constraints) {
  const l2 = [];
  if (constraints.needs_charts) l2.push('chart-visualization');
  if (constraints.needs_diagrams) l2.push('diagram-design');
  if (constraints.needs_images) l2.push('image-generator');
  return l2;
}

export function routePresentation(constraints = {}, probe = null, catalog = null) {
  const loadedCatalog = catalog || loadCatalog();
  const activeProbe = probe || probeEnvironment();
  const catalogMap = new Map(loadedCatalog.entries.map((e) => [e.id, e]));

  const editable = constraints.editable_pptx ?? null;
  const audience = constraints.audience ?? null;
  const explicitTool = constraints.explicit_tool ?? null;
  const installTolerance = constraints.install_tolerance ?? 'gated';

  // Rule 1: Zero-install hard requirement without mandatory .pptx
  if (installTolerance === 'none' && editable !== true) {
    return {
      status: 'routed',
      pipeline: {
        l1: [],
        l2: [],
        l3: 'fallback-html',
        l4: 'html-build-qa'
      },
      fallback_l3: null,
      degradation_mode: null,
      availability: {
        'fallback-html': checkAvailability('fallback-html', catalogMap, activeProbe)
      },
      warnings: []
    };
  }

  // Rule 2: Missing critical constraints -> ask 1 clarifying question instead of guessing
  if (editable === null && audience === null && !explicitTool) {
    return {
      status: 'needs_clarification',
      clarifying_question:
        'Before choosing a tool, confirm 2 constraints: (1) Must the final file be an editable .pptx, or are HTML/PDF fine? (2) Who is the audience/genre (business report, academic defense, developer talk, or visual pitch)?',
      pipeline: null
    };
  }

  // Rule 3: Explicit SaaS request (gamma / canva)
  if (explicitTool === 'gamma' || explicitTool === 'canva') {
    const avail = checkAvailability(explicitTool, catalogMap, activeProbe);
    const fallbackL3 = editable === true ? 'pptx' : 'marp-cli';
    if (avail.status === 'credentials_missing') {
      return {
        status: 'degraded',
        pipeline: {
          l1: [],
          l2: buildL2(constraints),
          l3: explicitTool,
          l4: 'outline-qa'
        },
        degradation_mode: 'structured_markdown_outline',
        fallback_l3: fallbackL3,
        missing_prerequisites: catalogMap.get(explicitTool)?.requirements?.env_vars || [],
        availability: {
          [explicitTool]: avail,
          [fallbackL3]: checkAvailability(fallbackL3, catalogMap, activeProbe)
        },
        warnings: [
          `${explicitTool} credentials/MCP/browser unavailable; degrading to structured import outline with optional ${fallbackL3} fallback.`
        ]
      };
    }
    return {
      status: 'routed',
      pipeline: {
        l1: [],
        l2: buildL2(constraints),
        l3: explicitTool,
        l4: 'saas-export-qa'
      },
      degradation_mode: null,
      fallback_l3: fallbackL3,
      availability: { [explicitTool]: avail },
      warnings: []
    };
  }

  let l1 = [];
  let l2 = buildL2(constraints);
  let l3 = 'pptx';
  let fallbackL3 = 'marp-cli';
  let l4 = 'pptx_static_qa';
  const warnings = [];

  // Rule 4: Existing .pptx beautification / template filling
  if (constraints.has_existing_pptx || constraints.has_template) {
    l1 = ['slide-skill'];
    l3 = 'ppt-master';
    fallbackL3 = 'pptx';
    l4 = 'pptx_static_qa';
  } else if (audience === 'academic') {
    // Rule 5: Academic thesis / defense
    l1 = ['academic-pptx-skill'];
    l3 = editable === false ? 'marp-cli' : 'pptx';
    fallbackL3 = editable === false ? 'fallback-html' : 'ppt-master';
    l4 = editable === false ? 'html-build-qa' : 'pptx_static_qa';
  } else if (audience === 'developer' && editable !== true) {
    // Rule 6: Developer code talk
    l1 = [];
    l3 = 'slidev';
    fallbackL3 = 'marp-cli';
    l4 = 'html-build-qa';
  } else if (audience === 'explainer' && editable !== true) {
    // Rule 7: Architecture / diff explainer
    l1 = [];
    l3 = 'visual-explainer';
    fallbackL3 = 'fallback-html';
    l4 = 'html-build-qa';
  } else if (audience === 'pitch' && editable !== true) {
    // Rule 8: High-motion web pitch
    l1 = [];
    l3 = 'frontend-slides';
    fallbackL3 = 'fallback-html';
    l4 = 'html-build-qa';
  } else if (editable === true || audience === 'business') {
    // Rule 9: Editable business .pptx
    l1 = ['slide-skill'];
    l3 = constraints.high_polish ? 'ppt-master' : 'pptx';
    fallbackL3 = l3 === 'pptx' ? 'ppt-master' : 'pptx';
    l4 = 'pptx_static_qa';
  } else {
    // Rule 10: Quick Markdown / non-editable deck
    l3 = 'marp-cli';
    fallbackL3 = 'fallback-html';
    l4 = 'html-build-qa';
  }

  const allIds = [...l1, ...l2, l3, fallbackL3].filter(Boolean);
  const availability = {};
  for (const id of allIds) {
    availability[id] = checkAvailability(id, catalogMap, activeProbe);
  }

  if (l4 === 'pptx_static_qa' && !activeProbe.capabilities?.pptx_pixel_qa) {
    warnings.push(
      'soffice/pdftoppm not found: .pptx static XML geometry/density QA will run, but pixel-level visual rendering cannot be verified automatically.'
    );
  }

  // If primary L3 needs install or runtime and fallback is already ready, surface it clearly
  const primaryAvail = availability[l3];
  if (primaryAvail?.status === 'runtime_missing') {
    warnings.push(
      `Primary renderer "${l3}" is missing runtime(s): ${primaryAvail.missing_runtimes.join(', ')}. Consider fallback "${fallbackL3}".`
    );
  }

  return {
    status: 'routed',
    pipeline: { l1, l2, l3, l4 },
    fallback_l3: fallbackL3,
    degradation_mode: null,
    availability,
    warnings
  };
}

function parseCliArgs(argv) {
  let inputJson = '{}';
  let inputFile = null;
  let probePath = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputJson = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--input-file' && argv[i + 1]) {
      inputFile = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--probe' && argv[i + 1]) {
      probePath = argv[i + 1];
      i += 1;
    }
  }
  return { inputJson, inputFile, probePath };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { inputJson, inputFile, probePath } = parseCliArgs(process.argv.slice(2));
  const constraints = inputFile
    ? readJsonStripBom(inputFile)
    : JSON.parse(inputJson.replace(/^\uFEFF/, ''));
  const probe = probePath ? readJsonStripBom(probePath) : probeEnvironment();
  const result = routePresentation(constraints, probe);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
