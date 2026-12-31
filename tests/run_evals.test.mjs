import test from 'node:test';
import assert from 'node:assert/strict';
import { runEvalSuite } from '../scripts/run_evals.mjs';

test('runEvalSuite achieves 100% deterministic pass across all 16 benchmark cases T1-T16', () => {
  const summary = runEvalSuite({ mode: 'deterministic' });
  assert.equal(summary.total, 16);
  assert.equal(summary.passed, 16, `Failed cases: ${JSON.stringify(summary.results.filter((r) => !r.passed))}`);
  assert.equal(summary.accuracy, 1);
});

test('runEvalSuite judge mode scores LLM predictions accurately and enforces T4 l2_any_of', () => {
  const summary = runEvalSuite({
    mode: 'judge',
    predictions: [
      { id: 'T1', constraints: { editable_pptx: true, audience: 'business', needs_charts: true } },
      { id: 'T4', constraints: { editable_pptx: false, audience: 'developer', needs_charts: false, needs_diagrams: false } },
      { id: 'T7', constraints: { editable_pptx: false, audience: 'pitch' } } // Wrong: T7 should ask clarification
    ]
  });
  const t1 = summary.results.find((r) => r.id === 'T1');
  const t4 = summary.results.find((r) => r.id === 'T4');
  const t7 = summary.results.find((r) => r.id === 'T7');
  assert.equal(t1.passed, true);
  assert.equal(t4.passed, false);
  assert.ok(t4.failures.some((f) => f.includes('l2: expected at least one of')));
  assert.equal(t7.passed, false);
  assert.ok(t7.failures.some((f) => f.includes('needs_clarification')));
});
