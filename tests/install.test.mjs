import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installSkill } from '../scripts/install.mjs';

test('installSkill supports dry-run and copies skill files without symlinks across targets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-install-'));
  try {
    const dry = installSkill({ target: 'all', scope: 'global', home: tmp, dryRun: true });
    assert.equal(dry.length, 4);
    assert.equal(fs.existsSync(dry[0].destDir), false);

    const real = installSkill({ target: 'workbuddy', scope: 'global', home: tmp, dryRun: false });
    assert.equal(real.length, 1);
    const copiedSkill = path.join(tmp, '.codebuddy', 'skills', 'ppt-router', 'SKILL.md');
    assert.equal(fs.existsSync(copiedSkill), true);
    assert.equal(fs.lstatSync(path.join(tmp, '.codebuddy', 'skills', 'ppt-router')).isSymbolicLink(), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
