#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function commandExists(cmd, { platform = process.platform, env = process.env } = {}) {
  const finder = platform === 'win32' ? 'where.exe' : 'which';
  try {
    const out = execFileSync(finder, [cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env
    }).trim();
    if (!out) return { found: false, path: null, is_stub: false };
    const firstPath = out.split(/\r?\n/)[0].trim();
    const isWindowsStub =
      platform === 'win32' &&
      /\\Microsoft\\WindowsApps\\python3?\.exe$/i.test(firstPath);
    return {
      found: !isWindowsStub,
      path: firstPath,
      is_stub: isWindowsStub
    };
  } catch {
    return { found: false, path: null, is_stub: false };
  }
}

function scanSkillDir(rootDir, sourceLabel, resultsMap) {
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
        resultsMap.set(entry.name, {
          name: entry.name,
          path: skillDir,
          source: sourceLabel
        });
      }
    }
  }
}

function discoverPluginSkillDirs(basePluginRoot) {
  const dirs = [];
  if (!basePluginRoot || !fs.existsSync(basePluginRoot)) return dirs;
  try {
    for (const entry of fs.readdirSync(basePluginRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillsSubdir = path.join(basePluginRoot, entry.name, 'skills');
      if (fs.existsSync(skillsSubdir)) {
        dirs.push({ dir: skillsSubdir, label: `plugin:${entry.name}` });
      }
    }
  } catch {
    // ignore unreadable directories
  }
  return dirs;
}

export function probeEnvironment(options = {}) {
  const cwd = options.cwd || process.cwd();
  const home = options.home || os.homedir();
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const extraSkillDirs = [...(options.extraSkillDirs || [])];

  if (env.PPT_ROUTER_EXTRA_SKILL_DIRS) {
    for (const p of env.PPT_ROUTER_EXTRA_SKILL_DIRS.split(path.delimiter)) {
      if (p.trim()) extraSkillDirs.push(p.trim());
    }
  }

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
    ...discoverPluginSkillDirs(path.join(home, '.gemini', 'config', 'plugins')),
    ...discoverPluginSkillDirs(path.join(cwd, '.agents', 'plugins')),
    ...extraSkillDirs.map((dir) => ({ dir, label: 'extra' }))
  ];

  // Also inspect sibling plugins if the repo lives alongside a shared plugins/ directory
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..', '..', '..');
  const parentPlugins = path.join(path.dirname(repoRoot), 'plugins');
  for (const discovered of discoverPluginSkillDirs(parentPlugins)) {
    skillRoots.push(discovered);
  }

  const skillsMap = new Map();
  for (const root of skillRoots) {
    scanSkillDir(root.dir, root.label, skillsMap);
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

  return {
    platform,
    cwd,
    skills: Array.from(skillsMap.values()),
    runtimes,
    renderers,
    saas_env,
    capabilities: {
      shell: true,
      pptx_pixel_qa: Boolean(renderers.soffice.found && renderers.pdftoppm.found)
    }
  };
}

function parseArgs(argv) {
  const extraSkillDirs = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--extra-skill-dir' && argv[i + 1]) {
      extraSkillDirs.push(argv[i + 1]);
      i += 1;
    }
  }
  return { extraSkillDirs };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const result = probeEnvironment({ extraSkillDirs: args.extraSkillDirs });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
