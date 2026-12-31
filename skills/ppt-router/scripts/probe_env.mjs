#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG_PATH = path.resolve(SCRIPT_DIR, '..', 'references', 'catalog.json');

function commandExists(cmd, { platform = process.platform, env = process.env } = {}) {
  const finder = platform === 'win32' ? 'where.exe' : 'which';
  const candidateCmd = platform === 'win32' && cmd === 'npx' ? 'npx.cmd' : cmd;
  try {
    const out = execFileSync(finder, [candidateCmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env
    }).trim();
    if (!out) return { found: false, path: null, is_stub: false, executable: false };
    const firstPath = out.split(/\r?\n/)[0].trim();
    const isWindowsStub =
      platform === 'win32' &&
      /\\Microsoft\\WindowsApps\\python3?\.exe$/i.test(firstPath);

    let executable = !isWindowsStub;
    if (executable && cmd === 'npx') {
      try {
        if (platform === 'win32') {
          execFileSync('cmd.exe', ['/d', '/s', '/c', `"${firstPath}" --version`], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            env,
            windowsVerbatimArguments: true
          });
        } else {
          execFileSync(firstPath, ['--version'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            env
          });
        }
      } catch {
        executable = false;
      }
    }

    return {
      found: executable,
      path: firstPath,
      is_stub: isWindowsStub,
      executable
    };
  } catch {
    return { found: false, path: null, is_stub: false, executable: false };
  }
}

export function extractSkillMetadata(skillMdPath) {
  try {
    const raw = fs.readFileSync(skillMdPath, 'utf8').replace(/^\uFEFF/, '');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return { name: null, description: '' };
    const fm = match[1];
    const nameMatch = fm.match(/^name:\s*['"]?([^\r\n'"]+)['"]?\s*$/m);

    // Handle single-line or block-scalar (> / | / >-) YAML description
    let description = '';
    const blockMatch = fm.match(/^description:\s*[>|]-?\s*\r?\n((?:[ \t]+.*\r?\n?)*)/m);
    if (blockMatch) {
      description = blockMatch[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ');
    } else {
      const inlineMatch = fm.match(/^description:\s*['"]?(.+?)['"]?\s*$/m);
      if (inlineMatch) description = inlineMatch[1].trim();
    }
    return {
      name: nameMatch ? nameMatch[1].trim() : null,
      description: description.slice(0, 400)
    };
  } catch {
    return { name: null, description: '' };
  }
}

function inferCapabilityRoles(skillName, description, capabilityRoles) {
  if (!capabilityRoles) return [];
  const haystack = `${skillName} ${description}`.toLowerCase();
  const matched = [];
  for (const [roleId, roleDef] of Object.entries(capabilityRoles)) {
    const byName = (roleDef.preferred_names || []).some(
      (n) => n.toLowerCase() === skillName.toLowerCase()
    );
    const byKeyword = (roleDef.keywords || []).some((kw) => haystack.includes(kw.toLowerCase()));
    if (byName || byKeyword) {
      matched.push(roleId);
    }
  }
  return matched;
}

function scanSkillDir(rootDir, sourceLabel, resultsMap, capabilityRoles) {
  if (!rootDir || !fs.existsSync(rootDir)) return;
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillDir = path.join(rootDir, entry.name);
    const skillMd = path.join(skillDir, 'SKILL.md');
    if (fs.existsSync(skillMd)) {
      if (!resultsMap.has(entry.name)) {
        const meta = extractSkillMetadata(skillMd);
        const inferredRoles = inferCapabilityRoles(
          meta.name || entry.name,
          meta.description,
          capabilityRoles
        );
        resultsMap.set(entry.name, {
          name: entry.name,
          path: skillDir,
          source: sourceLabel,
          description: meta.description,
          inferred_roles: inferredRoles
        });
      }
    }
  }
}

function readDisabledPluginsMap(home) {
  const disabled = new Set();
  const configPath = path.join(home, '.gemini', 'config', 'config.json');
  try {
    if (!fs.existsSync(configPath)) return disabled;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    const plugins = parsed?.plugins || {};
    for (const [dirName, cfg] of Object.entries(plugins)) {
      if (cfg && cfg.enabled === false) disabled.add(dirName);
    }
  } catch {
    // ignore malformed config
  }
  return disabled;
}

function isPluginDisabled(pluginDir, disabledSet) {
  const dirName = path.basename(pluginDir);
  if (disabledSet.has(dirName)) return true;
  const pluginJsonPath = path.join(pluginDir, 'plugin.json');
  try {
    if (fs.existsSync(pluginJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed?.disabled === true) return true;
    }
  } catch {
    // ignore malformed plugin.json
  }
  return false;
}

function discoverPluginSkillDirs(basePluginRoot, disabledSet) {
  const dirs = [];
  if (!basePluginRoot || !fs.existsSync(basePluginRoot)) return dirs;
  try {
    for (const entry of fs.readdirSync(basePluginRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pluginDir = path.join(basePluginRoot, entry.name);
      if (isPluginDisabled(pluginDir, disabledSet)) continue;
      const skillsSubdir = path.join(pluginDir, 'skills');
      if (fs.existsSync(skillsSubdir)) {
        dirs.push({ dir: skillsSubdir, label: `plugin:${entry.name}` });
      }
    }
  } catch {
    // ignore unreadable directories
  }
  return dirs;
}

function loadCapabilityRoles(catalogPath) {
  try {
    const raw = fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw).capability_roles || {};
  } catch {
    return {};
  }
}

export function probeEnvironment(options = {}) {
  const cwd = options.cwd || process.cwd();
  const home = options.home || os.homedir();
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const extraSkillDirs = [...(options.extraSkillDirs || [])];
  const capabilityRoles = options.capabilityRoles || loadCapabilityRoles(options.catalogPath || DEFAULT_CATALOG_PATH);

  if (env.PPT_ROUTER_EXTRA_SKILL_DIRS) {
    for (const p of env.PPT_ROUTER_EXTRA_SKILL_DIRS.split(path.delimiter)) {
      if (p.trim()) extraSkillDirs.push(p.trim());
    }
  }

  const disabledSet = readDisabledPluginsMap(home);
  const skillRoots = [
    { dir: path.join(cwd, '.agents', 'skills'), label: 'workspace:.agents' },
    { dir: path.join(cwd, '.claude', 'skills'), label: 'workspace:.claude' },
    { dir: path.join(cwd, '.codebuddy', 'skills'), label: 'workspace:.codebuddy' },
    { dir: path.join(cwd, '.workbuddy', 'skills'), label: 'workspace:.workbuddy' },
    { dir: path.join(cwd, '.cursor', 'skills'), label: 'workspace:.cursor' },
    { dir: path.join(home, '.agents', 'skills'), label: 'global:.agents' },
    { dir: path.join(home, '.claude', 'skills'), label: 'global:.claude' },
    { dir: path.join(home, '.codebuddy', 'skills'), label: 'global:.codebuddy' },
    { dir: path.join(home, '.workbuddy', 'skills'), label: 'global:.workbuddy' },
    { dir: path.join(home, '.cursor', 'skills'), label: 'global:.cursor' },
    ...discoverPluginSkillDirs(path.join(home, '.gemini', 'config', 'plugins'), disabledSet),
    ...discoverPluginSkillDirs(path.join(cwd, '.agents', 'plugins'), disabledSet),
    ...extraSkillDirs.map((dir) => ({ dir, label: 'extra' }))
  ];

  // Also inspect sibling plugins if the repo lives alongside a shared plugins/ directory
  const repoRoot = path.resolve(SCRIPT_DIR, '..', '..', '..');
  const parentPlugins = path.join(path.dirname(repoRoot), 'plugins');
  for (const discovered of discoverPluginSkillDirs(parentPlugins, disabledSet)) {
    skillRoots.push(discovered);
  }

  const skillsMap = new Map();
  for (const root of skillRoots) {
    scanSkillDir(root.dir, root.label, skillsMap, capabilityRoles);
  }

  const probeCmd = options.commandProbeFn || ((cmd) => commandExists(cmd, { platform, env }));

  const pythonCmd = probeCmd('python');
  const python3Cmd = probeCmd('python3');
  const realPython = pythonCmd.found
    ? pythonCmd
    : python3Cmd.found
      ? python3Cmd
      : { found: false, path: pythonCmd.path || python3Cmd.path, is_stub: pythonCmd.is_stub || python3Cmd.is_stub };

  const sofficeCmd = probeCmd('soffice');
  const libreofficeCmd = probeCmd('libreoffice');

  const runtimes = {
    node: probeCmd('node'),
    npx: probeCmd('npx'),
    git: probeCmd('git'),
    python: realPython,
    ffmpeg: probeCmd('ffmpeg')
  };

  const renderers = {
    soffice: sofficeCmd.found ? sofficeCmd : libreofficeCmd,
    pdftoppm: probeCmd('pdftoppm'),
    marp: probeCmd('marp'),
    slidev: probeCmd('slidev'),
    playwright: probeCmd('playwright')
  };

  // Presence-only boolean check; never read or return secret values.
  const saas_env = {
    GAMMA_API_KEY: Boolean(env.GAMMA_API_KEY && env.GAMMA_API_KEY.trim().length > 0),
    CANVA_ACCESS_TOKEN: Boolean(env.CANVA_ACCESS_TOKEN && env.CANVA_ACCESS_TOKEN.trim().length > 0)
  };

  const hostCapsRaw =
    options.hostCaps ||
    (env.PPT_ROUTER_HOST_CAPS ? env.PPT_ROUTER_HOST_CAPS.split(',').map((s) => s.trim()).filter(Boolean) : null);

  const hostCapsProvided = Array.isArray(hostCapsRaw);
  const hostCapSet = new Set(hostCapsRaw || []);
  const mcpSaas = [];
  if (hostCapSet.has('mcp:gamma')) mcpSaas.push('gamma');
  if (hostCapSet.has('mcp:canva')) mcpSaas.push('canva');

  return {
    platform,
    cwd,
    skills: Array.from(skillsMap.values()),
    runtimes,
    renderers,
    saas_env,
    capabilities: {
      shell: true,
      pptx_pixel_qa: Boolean(renderers.soffice.found && renderers.pdftoppm.found),
      host_caps_provided: hostCapsProvided,
      browser: hostCapsProvided ? hostCapSet.has('browser') : null,
      image_tool: hostCapsProvided ? hostCapSet.has('image_tool') : null,
      mcp_saas: mcpSaas
    }
  };
}

function parseArgs(argv) {
  const extraSkillDirs = [];
  let hostCaps = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--extra-skill-dir' && argv[i + 1]) {
      extraSkillDirs.push(argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--host-caps' && argv[i + 1]) {
      hostCaps = argv[i + 1].split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
    }
  }
  return { extraSkillDirs, hostCaps };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const result = probeEnvironment({ extraSkillDirs: args.extraSkillDirs, hostCaps: args.hostCaps });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
