import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from '../skills/ppt-router/scripts/audit_skill.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('manifests, SKILL.md frontmatter, AGENTS.md budget, and catalog schema are valid', () => {
  const rootPlugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  assert.equal(rootPlugin.name, 'ppt-router');

  const claudePlugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(claudePlugin.name, 'ppt-router');
  assert.equal(claudePlugin.skills, './skills/');

  const agentsStat = fs.statSync(path.join(REPO_ROOT, 'AGENTS.md'));
  assert.ok(agentsStat.size < 24000, 'AGENTS.md must remain well below 24KB limit');

  const skillMd = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'ppt-router', 'SKILL.md'), 'utf8');
  const fm = parseFrontmatter(skillMd);
  assert.ok(fm);
  assert.equal(fm.name, 'ppt-router');
  assert.equal(fm.hasDescription, true);

  const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'skills', 'ppt-router', 'references', 'catalog.json'), 'utf8'));
  assert.equal(catalog.policy, 'hard-rules-no-static-weights');
  assert.ok(catalog.entries.length >= 10);
  for (const entry of catalog.entries) {
    assert.ok(['L1', 'L2', 'L3'].includes(entry.layer), `Unexpected layer ${entry.layer}`);
    assert.equal(entry.weight, undefined, 'catalog.json must not contain static scoring weights');
    assert.equal(entry.score, undefined, 'catalog.json must not contain static scores');
  }

  const evals = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'evals', 'evals.json'), 'utf8'));
  assert.equal(evals.evals.length, 9);
});
