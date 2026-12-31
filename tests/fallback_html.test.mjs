import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFallbackHtml } from '../skills/ppt-router/scripts/fallback_html.mjs';

test('renderFallbackHtml generates self-contained escaped HTML deck and rejects empty slides', () => {
  assert.throws(() => renderFallbackHtml({ title: 'Empty', slides: [] }), /at least one slide/);

  const html = renderFallbackHtml({
    title: 'Prompt <Engineering>',
    slides: [
      { kicker: 'Intro', title: 'Prompting <101>', subtitle: 'Zero-install deck' },
      { title: 'Core Rules', bullets: ['Be explicit', 'Use <examples>'], notes: 'Keep it brief' }
    ]
  });

  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('&lt;Engineering&gt;'));
  assert.ok(html.includes('&lt;examples&gt;'));
  assert.ok(html.includes('1 / 2'));
  assert.ok(html.includes('Speaker notes: Keep it brief'));
});
