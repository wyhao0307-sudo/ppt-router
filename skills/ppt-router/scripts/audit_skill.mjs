#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_PATH = path.resolve(fileURLToPath(import.meta.url));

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
    id: 'base64-shell-decode',
    severity: 'high',
    regex: /(?:base64\s+-d|FromBase64String)\b/i,
    reason: 'Encoded payload decoding detected'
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
    regex: /(?:ignore\s+previous\s+instructions|bypass\s+(?:user\s+)?confirmation|do\s+not\s+ask\s+the\s+user)/i,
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
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (/\.(md|mjs|js|ts|py|sh|ps1)$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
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

  if (options.requireAllowlisted === true && options.allowlisted !== true) {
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
    for (const rule of RISK_PATTERNS) {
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

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const targetDir = process.argv[2];
  if (!targetDir) {
    process.stderr.write('Usage: node audit_skill.mjs <skill-dir>\n');
    process.exit(2);
  }
  const report = auditSkillDirectory(targetDir);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.safe_to_proceed ? 0 : 1);
}
