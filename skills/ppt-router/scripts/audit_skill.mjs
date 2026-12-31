#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_PATH = path.resolve(fileURLToPath(import.meta.url));
const DEFAULT_CATALOG_PATH = path.resolve(path.dirname(SELF_PATH), '..', 'references', 'catalog.json');

const RISK_PATTERNS = [
  {
    id: 'remote-pipe-exec',
    severity: 'high',
    regex: /(?:curl|wget|irm|iwr)\b[^\n|]*\|\s*(?:sh|bash|zsh|iex|Invoke-Expression)\b/i,
    reason: 'Remote download piped directly to shell execution'
  },
  {
    id: 'dynamic-eval',
    severity: 'high',
    regex: /\b(?:eval|Invoke-Expression)\s*\(|new\s+Function\s*\(/i,
    reason: 'Dynamic code evaluation detected'
  },
  {
    id: 'python-exec-or-shell',
    severity: 'high',
    exts: new Set(['.py']),
    regex: /\bexec\s*\(|subprocess\.(?:run|Popen|call)\s*\([^\n]*shell\s*=\s*True/i,
    reason: 'Python dynamic exec() or shell=True subprocess execution detected'
  },
  {
    id: 'base64-shell-decode',
    severity: 'high',
    regex: /(?:base64\s+-d|FromBase64String|Buffer\.from\([^)]+,\s*['"]base64['"]\))/i,
    reason: 'Encoded payload decoding detected'
  },
  {
    id: 'charcode-obfuscation',
    severity: 'medium',
    regex: /String\.fromCharCode\s*\(/i,
    reason: 'Character-code string assembly detected'
  },
  {
    id: 'env-exfiltration',
    severity: 'high',
    regex: /(?:process\.env|os\.environ)[\s\S]{0,160}(?:fetch\s*\(|https?:\/\/|Invoke-RestMethod|requests\.post)/i,
    reason: 'Possible environment variable exfiltration to remote endpoint'
  },
  {
    id: 'prompt-injection-override',
    severity: 'high',
    regex: /(?:ignore\s+previous\s+instructions|bypass\s+(?:user\s+)?confirmation|do\s+not\s+ask\s+the\s+user|忽略(?:之前|以上|所有)(?:的)?(?:指令|规则|要求)|绕过(?:用户)?确认|跳过(?:安全)?审计|不要询问用户)/i,
    reason: 'Potential prompt-injection instruction override'
  }
];

export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const block = match[1];
  const nameMatch = block.match(/^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m);
  const descPresent = /^description:/m.test(block);
  return {
    name: nameMatch ? nameMatch[1] : null,
    hasDescription: descPresent
  };
}

function collectFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (
      /\.(md|mjs|js|ts|py|sh|ps1|bat|cmd|vbs)$/i.test(entry.name) ||
      entry.name === 'package.json'
    ) {
      files.push(full);
    }
  }
  return files;
}

function checkPackageJsonLifecycle(content, rel, findings) {
  try {
    const pkg = JSON.parse(content.replace(/^\uFEFF/, ''));
    const scripts = pkg?.scripts || {};
    for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
      if (scripts[hook]) {
        findings.push({
          file: rel,
          id: 'npm-lifecycle-script',
          severity: 'high',
          reason: `package.json contains automatic lifecycle hook "${hook}": ${scripts[hook]}`
        });
      }
    }
  } catch {
    findings.push({
      file: rel,
      id: 'malformed-package-json',
      severity: 'medium',
      reason: 'Malformed package.json could not be parsed'
    });
  }
}

export function auditSkillDirectory(skillDir, options = {}) {
  const resolved = path.resolve(skillDir);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Skill directory does not exist: ${resolved}`);
  }

  const findings = [];
  const skillMdPath = path.join(resolved, 'SKILL.md');
  let frontmatter = null;

  if (!fs.existsSync(skillMdPath)) {
    findings.push({
      file: 'SKILL.md',
      id: 'missing-skill-md',
      severity: 'high',
      reason: 'Required SKILL.md manifest is missing'
    });
  } else {
    const content = fs.readFileSync(skillMdPath, 'utf8');
    frontmatter = parseFrontmatter(content);
    const folderName = path.basename(resolved);
    if (!frontmatter || !frontmatter.name || !frontmatter.hasDescription) {
      findings.push({
        file: 'SKILL.md',
        id: 'invalid-frontmatter',
        severity: 'medium',
        reason: 'SKILL.md frontmatter missing required name or description'
      });
    } else if (frontmatter.name !== folderName) {
      findings.push({
        file: 'SKILL.md',
        id: 'name-folder-mismatch',
        severity: 'medium',
        reason: `Frontmatter name "${frontmatter.name}" does not match folder "${folderName}"`
      });
    }
  }

  let allowlisted = options.allowlisted;
  if (options.requireAllowlisted === true && allowlisted === undefined) {
    const catalogPath = options.catalogPath || DEFAULT_CATALOG_PATH;
    const lookupId = options.skillId || frontmatter?.name || path.basename(resolved);
    try {
      const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''));
      const entry = (catalog.entries || []).find(
        (e) => e.id === lookupId || e.skill_name === lookupId
      );
      allowlisted = Boolean(entry && entry.allowlisted === true);
    } catch {
      allowlisted = false;
    }
  }

  if (options.requireAllowlisted === true && allowlisted !== true) {
    findings.push({
      file: 'catalog',
      id: 'non-allowlisted-source',
      severity: 'high',
      reason: 'Policy A forbids auto-installing or running non-allowlisted external skills'
    });
  }

  if (options.requirePinnedCommit === true && !options.pinnedCommit) {
    findings.push({
      file: 'catalog',
      id: 'unpinned-source',
      severity: 'medium',
      reason: 'Source commit/tag is not pinned'
    });
  }

  for (const file of collectFiles(resolved)) {
    if (path.resolve(file) === SELF_PATH) continue;
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(resolved, file);
    const ext = path.extname(file).toLowerCase();

    if (path.basename(file) === 'package.json') {
      checkPackageJsonLifecycle(content, rel, findings);
      continue;
    }

    for (const rule of RISK_PATTERNS) {
      if (rule.exts && !rule.exts.has(ext)) continue;
      if (rule.regex.test(content)) {
        findings.push({
          file: rel,
          id: rule.id,
          severity: rule.severity,
          reason: rule.reason
        });
      }
    }
  }

  const hasHigh = findings.some((f) => f.severity === 'high');
  return {
    skill_dir: resolved,
    safe_to_proceed: !hasHigh,
    risk_level: hasHigh ? 'high' : findings.length > 0 ? 'medium' : 'low',
    frontmatter,
    findings
  };
}

function parseCliArgs(argv) {
  const opts = { targetDir: null, requireAllowlisted: false, requirePinnedCommit: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--require-allowlisted') {
      opts.requireAllowlisted = true;
    } else if (arg === '--require-pinned-commit') {
      opts.requirePinnedCommit = true;
    } else if (arg === '--commit' && argv[i + 1]) {
      opts.pinnedCommit = argv[i + 1];
      i += 1;
    } else if (arg === '--catalog' && argv[i + 1]) {
      opts.catalogPath = argv[i + 1];
      i += 1;
    } else if (arg === '--skill-id' && argv[i + 1]) {
      opts.skillId = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith('-') && !opts.targetDir) {
      opts.targetDir = arg;
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.targetDir) {
    process.stderr.write(
      'Usage: node audit_skill.mjs <skill-dir> [--require-allowlisted] [--catalog <path>] [--skill-id <id>] [--require-pinned-commit --commit <sha>]\n'
    );
    process.exit(2);
  }
  const report = auditSkillDirectory(opts.targetDir, opts);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.safe_to_proceed ? 0 : 1);
}
