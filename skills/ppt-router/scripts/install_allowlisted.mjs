#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditSkillDirectory } from './audit_skill.mjs';
import { resolveInstallTargets } from '../../../scripts/install.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG_PATH = path.resolve(SCRIPT_DIR, '..', 'references', 'catalog.json');

function copyDirNoSymlinks(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    const stat = fs.lstatSync(srcPath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      copyDirNoSymlinks(srcPath, destPath);
    } else if (stat.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function defaultGitFetch({ repoUrl, ref, stagingRepoDir }) {
  execFileSync('git', ['clone', '--depth', '1', '--branch', ref || 'main', repoUrl, stagingRepoDir], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const sha = execFileSync('git', ['-C', stagingRepoDir, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  }).trim();
  return sha;
}

export function installAllowlistedSkill(options = {}) {
  const {
    id,
    target = 'agents',
    scope = 'global',
    commit = null,
    dryRun = false,
    catalogPath = DEFAULT_CATALOG_PATH,
    home = os.homedir(),
    cwd = process.cwd(),
    gitFetchFn = defaultGitFetch
  } = options;

  if (!id) throw new Error('Skill id is required (--id <catalog-id>)');

  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''));
  const entry = (catalog.entries || []).find((e) => e.id === id);

  if (!entry) {
    throw new Error(`Policy A block: "${id}" is not in catalog allowlist. Display source info only; never auto-install.`);
  }
  if (entry.allowlisted !== true) {
    throw new Error(`Policy A block: "${id}" is not allowlisted for automated installation.`);
  }
  if (entry.install?.type !== 'git-skill' || !entry.install?.repo_url) {
    throw new Error(`"${id}" does not use git-skill installation (install type: ${entry.install?.type || 'unknown'}).`);
  }

  const targets = resolveInstallTargets({ target, scope, home, cwd }).map((t) => ({
    ...t,
    destDir: path.join(path.dirname(t.destDir), entry.skill_name || entry.id)
  }));

  if (dryRun) {
    return {
      status: 'dry_run',
      id,
      repo_url: entry.install.repo_url,
      requested_ref: commit || entry.install.default_ref || 'main',
      targets
    };
  }

  const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-stage-'));
  const stagingRepoDir = path.join(stagingRoot, 'repo');
  try {
    const resolvedSha = gitFetchFn({
      repoUrl: entry.install.repo_url,
      ref: commit || entry.install.default_ref || 'main',
      stagingRepoDir
    });

    const candidateSubpath = entry.install.subpath
      ? path.join(stagingRepoDir, entry.install.subpath)
      : stagingRepoDir;
    const stagedSkillDir = fs.existsSync(path.join(candidateSubpath, 'SKILL.md'))
      ? candidateSubpath
      : stagingRepoDir;

    const auditReport = auditSkillDirectory(stagedSkillDir, {
      requireAllowlisted: true,
      allowlisted: true,
      requirePinnedCommit: true,
      pinnedCommit: resolvedSha
    });

    if (!auditReport.safe_to_proceed) {
      throw new Error(
        `Security audit blocked installation of "${id}" (${resolvedSha}): ${auditReport.findings.map((f) => f.id).join(', ')}`
      );
    }

    const installed = [];
    for (const t of targets) {
      copyDirNoSymlinks(stagedSkillDir, t.destDir);
      fs.writeFileSync(
        path.join(t.destDir, '.ppt-router-lock.json'),
        JSON.stringify(
          {
            id,
            repo_url: entry.install.repo_url,
            commit_sha: resolvedSha,
            audited_at: new Date().toISOString(),
            audit_risk: auditReport.risk_level
          },
          null,
          2
        )
      );
      installed.push(t.destDir);
    }

    return {
      status: 'installed',
      id,
      repo_url: entry.install.repo_url,
      commit_sha: resolvedSha,
      audit: auditReport,
      installed_dirs: installed
    };
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  const opts = { target: 'agents', scope: 'global', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--id' && argv[i + 1]) {
      opts.id = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--target' && argv[i + 1]) {
      opts.target = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--scope' && argv[i + 1]) {
      opts.scope = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--commit' && argv[i + 1]) {
      opts.commit = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--dry-run') {
      opts.dryRun = true;
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  try {
    const res = installAllowlistedSkill(opts);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
