import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeEnvironment } from '../skills/ppt-router/scripts/probe_env.mjs';

test('probeEnvironment discovers skills dynamically with SKILL.md roles, skips disabled plugins, checks hostCaps, and redacts secrets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-probe-'));
  try {
    const wsSkillDir = path.join(tmp, 'ws', '.agents', 'skills', 'pptx');
    fs.mkdirSync(wsSkillDir, { recursive: true });
    fs.writeFileSync(path.join(wsSkillDir, 'SKILL.md'), '---\nname: pptx\ndescription: Build editable pptx decks\n---\n');

    const extraDir = path.join(tmp, 'extra');
    fs.mkdirSync(path.join(extraDir, 'scientific-slides'), { recursive: true });
    fs.writeFileSync(
      path.join(extraDir, 'scientific-slides', 'SKILL.md'),
      '---\nname: scientific-slides\ndescription: >-\n  Create academic research presentation slides for conference talk and thesis defense.\n---\n'
    );
    fs.mkdirSync(path.join(extraDir, 'drawio-academic-skills'), { recursive: true });
    fs.writeFileSync(
      path.join(extraDir, 'drawio-academic-skills', 'SKILL.md'),
      '---\nname: drawio-academic-skills\ndescription: Generate draw.io architecture diagram SVGs\n---\n'
    );

    // Disabled plugin should be skipped
    const homeDir = path.join(tmp, 'home');
    const disabledPluginSkill = path.join(homeDir, '.gemini', 'config', 'plugins', 'disabled-plug', 'skills', 'hidden-skill');
    fs.mkdirSync(disabledPluginSkill, { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'config', 'plugins', 'disabled-plug', 'plugin.json'), '{"name":"disabled-plug","disabled":true}');
    fs.writeFileSync(path.join(disabledPluginSkill, 'SKILL.md'), '---\nname: hidden-skill\ndescription: should not load\n---\n');

    const secretGamma = 'sk-gamma-super-secret-value-12345';
    const result = probeEnvironment({
      cwd: path.join(tmp, 'ws'),
      home: homeDir,
      platform: 'win32',
      extraSkillDirs: [extraDir],
      hostCaps: ['browser', 'image_tool', 'mcp:gamma'],
      env: {
        GAMMA_API_KEY: secretGamma
      },
      commandProbeFn: (cmd) => {
        if (cmd === 'python') {
          return {
            found: false,
            path: 'C:\\Users\\Administrator\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe',
            is_stub: true,
            executable: false
          };
        }
        if (cmd === 'node' || cmd === 'npx') {
          return { found: true, path: `/bin/${cmd}`, is_stub: false, executable: true };
        }
        return { found: false, path: null, is_stub: false, executable: false };
      }
    });

    const names = result.skills.map((s) => s.name);
    assert.ok(names.includes('pptx'));
    assert.ok(names.includes('scientific-slides'));
    assert.ok(names.includes('drawio-academic-skills'));
    assert.equal(names.includes('hidden-skill'), false);

    const sciSkill = result.skills.find((s) => s.name === 'scientific-slides');
    assert.ok(sciSkill.inferred_roles.includes('l1_academic'));
    const diagSkill = result.skills.find((s) => s.name === 'drawio-academic-skills');
    assert.ok(diagSkill.inferred_roles.includes('l2_diagrams'));

    assert.equal(result.runtimes.python.found, false);
    assert.equal(result.runtimes.python.is_stub, true);
    assert.equal(result.runtimes.node.found, true);
    assert.equal(result.capabilities.host_caps_provided, true);
    assert.equal(result.capabilities.browser, true);
    assert.equal(result.capabilities.image_tool, true);
    assert.deepEqual(result.capabilities.mcp_saas, ['gamma']);
    assert.equal(result.saas_env.GAMMA_API_KEY, true);
    assert.equal(result.saas_env.CANVA_ACCESS_TOKEN, false);
    assert.equal(JSON.stringify(result).includes(secretGamma), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
