import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateDeckPlan } from '../skills/ppt-router/scripts/validate_deck_plan.mjs';

test('validateDeckPlan validates asset existence and flags density warnings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-router-plan-'));
  try {
    fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'assets', 'chart.png'), 'png');

    const validPlan = {
      title: 'Q3 Review',
      audience: 'business',
      editable_pptx: true,
      slides: [
        {
          index: 1,
          title: 'Growth Up 42%',
          bullets: ['Enterprise tier drove 68% ARR'],
          assets: [{ path: 'assets/chart.png', kind: 'chart', placement: 'right' }]
        }
      ]
    };
    const ok = validateDeckPlan(validPlan, { checkAssets: true, baseDir: tmp });
    assert.equal(ok.valid, true);
    assert.equal(ok.errors.length, 0);
    assert.equal(ok.warnings.length, 0);

    const brokenPlan = {
      title: 'Dense & Missing',
      editable_pptx: true,
      slides: [
        {
          index: 1,
          title: 'Too many bullets',
          bullets: ['1', '2', '3', '4', '5', 'This sixth bullet is also way too long for a readable slide deck layout!'],
          assets: [{ path: 'assets/missing.png', kind: 'image' }]
        }
      ]
    };
    const bad = validateDeckPlan(brokenPlan, { checkAssets: true, baseDir: tmp });
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.some((e) => e.includes('missing file on disk')));
    assert.ok(bad.warnings.some((w) => w.includes('exceeds recommended max of 5')));
    assert.ok(bad.warnings.some((w) => w.includes('text wrapping overflow')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
