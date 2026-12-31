import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeEnvironment } from '../skills/ppt-router/scripts/probe_env.mjs';

test('probeEnvironment discovers skills, detects WindowsApps Python stub, and redacts SaaS secrets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-probe-'));
  try {
    const wsSkillDir = path.join(tmp, 'ws', '.agents', 'skills', 'pptx');
    fs.mkdirSync(wsSkillDir, { recursive: true });
    fs.writeFileSync(path.join(wsSkillDir, 'SKILL.md'), '---\nname: pptx\ndescription: test\n---\n');

    const extraDir = path.join(tmp, 'extra');
    fs.mkdirSync(path.join(extraDir, 'slidev'), { recursive: true });
    fs.writeFileSync(path.join(extraDir, 'slidev', 'SKILL.md'), '---\nname: slidev\ndescription: test\n---\n');

    const secretGamma = 'sk-gamma-super-secret-value-12345';
    const result = probeEnvironment({
      cwd: path.join(tmp, 'ws'),
      home: path.join(tmp, 'home'),
      platform: 'win32',
      extraSkillDirs: [extraDir],
      env: {
        GAMMA_API_KEY: secretGamma
      },
      commandProbeFn: (cmd) => {
        if (cmd === 'python') {
          return {
            found: false,
            path: 'C:\\Users\\Administrator\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe',
            is_stub: true
          };
        }
        if (cmd === 'node' || cmd === 'npx') {
          return { found: true, path: `/bin/${cmd}`, is_stub: false };
        }
        return { found: false, path: null, is_stub: false };
      }
    });

    const names = result.skills.map((s) => s.name);
    assert.ok(names.includes('pptx'));
    assert.ok(names.includes('slidev'));
    assert.equal(result.runtimes.python.found, false);
    assert.equal(result.runtimes.python.is_stub, true);
    assert.equal(result.runtimes.node.found, true);
    assert.equal(result.saas_env.GAMMA_API_KEY, true);
    assert.equal(result.saas_env.CANVA_ACCESS_TOKEN, false);
    assert.equal(JSON.stringify(result).includes(secretGamma), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
