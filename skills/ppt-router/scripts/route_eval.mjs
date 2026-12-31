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

function findMatchingLocalSkill(roleId, probe, catalog) {
  const roleDef = catalog.capability_roles?.[roleId];
  const installed = probe.skills || [];
  if (!roleDef) return null;

  // 1. Exact preferred name match in priority order
  for (const preferred of roleDef.preferred_names || []) {
    const hit = installed.find((s) => s.name === preferred);
    if (hit) return hit;
  }

  // 2. Semantic role match inferred from local SKILL.md frontmatter
  const inferredHit = installed.find((s) => (s.inferred_roles || []).includes(roleId));
  return inferredHit || null;
}

function checkAvailability(id, catalogMap, probe, catalog) {
  // Check if id corresponds to a dynamic capability role first
  if (catalog.capability_roles?.[id]) {
    const localSkill = findMatchingLocalSkill(id, probe, catalog);
    if (localSkill) {
      return {
        id: localSkill.name,
        role: id,
        status: 'ready',
        source: localSkill.source,
        missing_runtimes: []
      };
    }
    return {
      id,
      role: id,
      status: 'local_skill_absent_use_search_or_fallback',
      missing_runtimes: []
    };
  }

  const entry = catalogMap.get(id);
  const installedSkills = probe.skills || [];
  const installedNames = new Set(installedSkills.map((s) => s.name));

  // If id isn't in catalog entries, check if it's a discovered local skill by exact name
  if (!entry) {
    if (installedNames.has(id)) {
      return { id, status: 'ready', missing_runtimes: [] };
    }
    return { id, status: 'unknown', missing_runtimes: [] };
  }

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
    const hasBrowser = probe.capabilities?.browser === true;
    const hasMcp = Boolean(probe.capabilities?.mcp_saas?.includes(id));
    if (hasKey || hasBrowser || hasMcp) {
      return { id, status: 'ready', missing_runtimes: [] };
    }
    return {
      id,
      status: 'credentials_missing',
      host_caps_provided: Boolean(probe.capabilities?.host_caps_provided),
      missing_runtimes: []
    };
  }

  if (entry.kind === 'subagent-or-tool') {
    if (probe.capabilities?.image_tool === true) {
      return { id, status: 'optional_host_tool', missing_runtimes: [] };
    }
    if (probe.capabilities?.host_caps_provided === false) {
      return { id, status: 'host_capability_unprobed', missing_runtimes: [] };
    }
    return { id, status: 'host_tool_unavailable', missing_runtimes: [] };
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

function resolveRoleOrPublic(roleId, publicFallbackId, probe, catalog, catalogMap) {
  const localSkill = findMatchingLocalSkill(roleId, probe, catalog);
  if (localSkill) {
    return { selectedId: localSkill.name, resolvedFromRole: roleId, isLocalDynamic: true };
  }
  return {
    selectedId: publicFallbackId,
    resolvedFromRole: roleId,
    isLocalDynamic: false,
    note: publicFallbackId
      ? `No local ${roleId} skill detected; falling back to public "${publicFallbackId}".`
      : `No local ${roleId} skill detected.`
  };
}

function buildL2(constraints, probe, catalog, catalogMap) {
  const l2 = [];
  if (constraints.needs_charts) {
    const chartSkill = findMatchingLocalSkill('l2_charts', probe, catalog);
    l2.push(chartSkill ? chartSkill.name : 'l2_charts');
  }
  if (constraints.needs_diagrams) {
    const diagSkill = findMatchingLocalSkill('l2_diagrams', probe, catalog);
    l2.push(diagSkill ? diagSkill.name : 'l2_diagrams');
  }
  if (constraints.needs_images) {
    l2.push('image-generator');
  }
  return l2;
}

function selectReadyFallback(primaryL3, candidates, catalogMap, probe, catalog) {
  const unique = candidates.filter((c) => c && c !== primaryL3);
  for (const cand of unique) {
    const avail = checkAvailability(cand, catalogMap, probe, catalog);
    if (avail.status === 'ready') {
      return { fallbackL3: cand, fallbackAvail: avail };
    }
  }
  for (const cand of unique) {
    const avail = checkAvailability(cand, catalogMap, probe, catalog);
    if (avail.status === 'allowlisted_install_required') {
      return { fallbackL3: cand, fallbackAvail: avail };
    }
  }
  const first = unique[0] || null;
  return {
    fallbackL3: first,
    fallbackAvail: first ? checkAvailability(first, catalogMap, probe, catalog) : null
  };
}

export function routePresentation(constraints = {}, probe = null, catalog = null) {
  const loadedCatalog = catalog || loadCatalog();
  const activeProbe = probe || probeEnvironment({ catalogPath: DEFAULT_CATALOG_PATH });
  const catalogMap = new Map((loadedCatalog.entries || []).map((e) => [e.id, e]));

  const editable = constraints.editable_pptx ?? null;
  const audience = constraints.audience ?? null;
  const explicitTool = constraints.explicit_tool ?? null;
  const installTolerance = constraints.install_tolerance ?? 'gated';

  // Rule 1A: Conflict when user demands both editable .pptx AND zero installs
  if (installTolerance === 'none' && editable === true) {
    const fallbackAvail = checkAvailability('fallback-html', catalogMap, activeProbe, loadedCatalog);
    return {
      status: 'conflict',
      conflict_reason:
        'Editable .pptx generation requires local Python/.pptx tooling, which conflicts with install_tolerance="none".',
      resolution_options: [
        'Allow gated installation/Python runtime to produce an editable .pptx',
        'Relax editability and generate an instant zero-install fallback-html presentation'
      ],
      pipeline: null,
      fallback_l3: 'fallback-html',
      availability: {
        'fallback-html': fallbackAvail
      }
    };
  }

  // Rule 1B: Zero-install hard requirement without mandatory .pptx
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
        'fallback-html': checkAvailability('fallback-html', catalogMap, activeProbe, loadedCatalog)
      },
      warnings: []
    };
  }

  // Rule 2: Missing critical constraints -> ask 1 clarifying question (matches SKILL.md OR rule)
  if (!explicitTool && (editable === null || audience === null)) {
    const missing = [];
    if (editable === null) missing.push('(1) Must the final file be an editable .pptx, or are HTML/PDF fine?');
    if (audience === null) missing.push('(2) Who is the audience/genre (business report, academic defense, developer talk, or visual pitch)?');
    return {
      status: 'needs_clarification',
      missing_constraints: [
        ...(editable === null ? ['editable_pptx'] : []),
        ...(audience === null ? ['audience'] : [])
      ],
      clarifying_question: `Before choosing a tool, confirm: ${missing.join(' ')}`,
      pipeline: null
    };
  }

  // Rule 3: Explicit SaaS request (gamma / canva)
  if (explicitTool === 'gamma' || explicitTool === 'canva') {
    const avail = checkAvailability(explicitTool, catalogMap, activeProbe, loadedCatalog);
    const { fallbackL3, fallbackAvail } = selectReadyFallback(
      explicitTool,
      editable === true ? ['pptx', 'ppt-master', 'marp-cli', 'fallback-html'] : ['marp-cli', 'fallback-html'],
      catalogMap,
      activeProbe,
      loadedCatalog
    );
    if (avail.status === 'credentials_missing') {
      const warnings = [
        `${explicitTool} credentials/MCP/browser unavailable; degrading to structured import outline with optional ${fallbackL3} fallback.`
      ];
      if (!activeProbe.capabilities?.host_caps_provided) {
        warnings.push('Host browser/MCP capabilities were not passed (--host-caps); verify whether active browser/MCP tools exist in your host.');
      }
      return {
        status: 'degraded',
        pipeline: {
          l1: [],
          l2: buildL2(constraints, activeProbe, loadedCatalog, catalogMap),
          l3: explicitTool,
          l4: 'outline-qa'
        },
        degradation_mode: 'structured_markdown_outline',
        fallback_l3: fallbackL3,
        missing_prerequisites: catalogMap.get(explicitTool)?.requirements?.env_vars || [],
        availability: {
          [explicitTool]: avail,
          ...(fallbackL3 ? { [fallbackL3]: fallbackAvail } : {})
        },
        warnings
      };
    }
    return {
      status: 'routed',
      pipeline: {
        l1: [],
        l2: buildL2(constraints, activeProbe, loadedCatalog, catalogMap),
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
  const l2 = buildL2(constraints, activeProbe, loadedCatalog, catalogMap);
  let l3 = 'pptx';
  let fallbackCandidates = ['marp-cli', 'fallback-html'];
  let l4 = 'pptx_static_qa';
  const warnings = [];

  if (constraints.has_existing_pptx || constraints.has_template) {
    // Rule 4: Existing .pptx beautification / template filling
    const densitySkill = findMatchingLocalSkill('l1_density', activeProbe, loadedCatalog);
    if (densitySkill) l1 = [densitySkill.name];
    l3 = 'ppt-master';
    fallbackCandidates = ['pptx', 'marp-cli', 'fallback-html'];
    l4 = 'pptx_static_qa';
  } else if (audience === 'academic') {
    // Rule 5: Academic thesis / defense (dynamic L1 academic skill if installed)
    const academicSkill = findMatchingLocalSkill('l1_academic', activeProbe, loadedCatalog);
    if (academicSkill) {
      l1 = [academicSkill.name];
    } else {
      warnings.push('No local academic slide-structure skill found; L1 academic framing will rely on ppt-router prompt guidelines (or search via npx skills find).');
    }
    l3 = editable === false ? 'marp-cli' : 'pptx';
    fallbackCandidates = editable === false ? ['fallback-html'] : ['ppt-master', 'marp-cli', 'fallback-html'];
    l4 = editable === false ? 'html-build-qa' : 'pptx_static_qa';
  } else if (audience === 'developer' && editable !== true) {
    // Rule 6: Developer code talk
    const codeSkill = findMatchingLocalSkill('l3_code_slides', activeProbe, loadedCatalog);
    l3 = codeSkill ? codeSkill.name : 'slidev';
    fallbackCandidates = ['marp-cli', 'fallback-html'];
    l4 = 'html-build-qa';
  } else if (audience === 'explainer' && editable !== true) {
    // Rule 7: Architecture / diff explainer
    const resolved = resolveRoleOrPublic('l3_explainer', 'marp-cli', activeProbe, loadedCatalog, catalogMap);
    l3 = resolved.selectedId;
    if (resolved.note) warnings.push(resolved.note);
    fallbackCandidates = ['marp-cli', 'fallback-html'];
    l4 = 'html-build-qa';
  } else if (audience === 'pitch' && editable !== true) {
    // Rule 8: High-motion web pitch
    const resolved = resolveRoleOrPublic('l3_html_pitch', 'marp-cli', activeProbe, loadedCatalog, catalogMap);
    l3 = resolved.selectedId;
    if (resolved.note) warnings.push(resolved.note);
    fallbackCandidates = ['marp-cli', 'fallback-html'];
    l4 = 'html-build-qa';
  } else if (editable === true || audience === 'business') {
    // Rule 9: Editable business .pptx
    const densitySkill = findMatchingLocalSkill('l1_density', activeProbe, loadedCatalog);
    if (densitySkill) l1 = [densitySkill.name];
    l3 = constraints.high_polish ? 'ppt-master' : 'pptx';
    fallbackCandidates = [l3 === 'pptx' ? 'ppt-master' : 'pptx', 'marp-cli', 'fallback-html'];
    l4 = 'pptx_static_qa';
  } else {
    // Rule 10: Generic Markdown quick deck
    l3 = 'marp-cli';
    fallbackCandidates = ['fallback-html'];
    l4 = 'html-build-qa';
  }

  const { fallbackL3, fallbackAvail } = selectReadyFallback(
    l3,
    fallbackCandidates,
    catalogMap,
    activeProbe,
    loadedCatalog
  );

  const allIds = [...l1, ...l2, l3, fallbackL3].filter(Boolean);
  const availability = {};
  for (const id of allIds) {
    availability[id] = checkAvailability(id, catalogMap, activeProbe, loadedCatalog);
  }
  if (fallbackL3 && fallbackAvail) {
    availability[fallbackL3] = fallbackAvail;
  }

  if (l4 === 'pptx_static_qa' && !activeProbe.capabilities?.pptx_pixel_qa) {
    warnings.push(
      'soffice/pdftoppm not found: .pptx static XML geometry/density QA will run, but pixel-level visual rendering cannot be verified automatically.'
    );
  }

  const primaryAvail = availability[l3];
  if (primaryAvail?.status === 'runtime_missing') {
    warnings.push(
      `Primary renderer "${l3}" is missing runtime(s): ${primaryAvail.missing_runtimes.join(', ')}. Ready fallback: "${fallbackL3}".`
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
