#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SOURCE_SKILL = path.resolve(SCRIPT_DIR, '..', 'skills', 'ppt-router');

const TARGET_MAP = {
  agents: '.agents',
  claude: '.claude',
  workbuddy: '.codebuddy',
  cursor: '.cursor'
};

export function resolveInstallTargets({ target = 'agents', scope = 'global', home = os.homedir(), cwd = process.cwd() } = {}) {
  const keys = target === 'all' ? Object.keys(TARGET_MAP) : [target];
  const base = scope === 'project' ? cwd : home;
  return keys.map((k) => {
    const dirName = TARGET_MAP[k];
    if (!dirName) throw new Error(`Unsupported install target "${k}". Expected one of: agents, claude, workbuddy, cursor, all`);
    return {
      target: k,
      scope,
      destDir: path.join(base, dirName, 'skills', 'ppt-router')
    };
  });
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function installSkill(options = {}) {
  const sourceDir = path.resolve(options.sourceDir || DEFAULT_SOURCE_SKILL);
  if (!fs.existsSync(path.join(sourceDir, 'SKILL.md'))) {
    throw new Error(`Invalid skill source directory: ${sourceDir}`);
  }
  const targets = resolveInstallTargets(options);
  const results = [];
  for (const t of targets) {
    if (!options.dryRun) {
      copyDirRecursive(sourceDir, t.destDir);
    }
    results.push({ ...t, sourceDir, dryRun: Boolean(options.dryRun) });
  }
  return results;
}

function parseArgs(argv) {
  const opts = { target: 'agents', scope: 'global', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--target' && argv[i + 1]) {
      opts.target = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--scope' && argv[i + 1]) {
      opts.scope = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--dry-run') {
      opts.dryRun = true;
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const results = installSkill(opts);
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
}
