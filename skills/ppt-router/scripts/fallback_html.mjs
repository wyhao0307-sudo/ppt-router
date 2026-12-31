#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSS_PATH = path.resolve(SCRIPT_DIR, '..', 'assets', 'fallback-theme.css');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderFallbackHtml(deckSpec, cssText = null) {
  const css = cssText ?? fs.readFileSync(DEFAULT_CSS_PATH, 'utf8');
  const title = escapeHtml(deckSpec.title || 'Presentation');
  const slides = Array.isArray(deckSpec.slides) ? deckSpec.slides : [];
  if (slides.length === 0) {
    throw new Error('Deck specification must include at least one slide');
  }

  const slidesHtml = slides
    .map((slide, idx) => {
      const isTitle = idx === 0 && !slide.bullets?.length;
      const kicker = slide.kicker ? `<div class="kicker">${escapeHtml(slide.kicker)}</div>` : '';
      const headingTag = isTitle ? 'h1' : 'h2';
      const heading = `<${headingTag}>${escapeHtml(slide.title || `Slide ${idx + 1}`)}</${headingTag}>`;
      const subtitle = slide.subtitle ? `<p class="subtitle">${escapeHtml(slide.subtitle)}</p>` : '';
      const bullets =
        Array.isArray(slide.bullets) && slide.bullets.length > 0
          ? `<ul>${slide.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`
          : '';
      const notes = slide.notes ? `<div class="notes-box">Speaker notes: ${escapeHtml(slide.notes)}</div>` : '';
      return `<section class="slide${idx === 0 ? ' active' : ''}${isTitle ? ' title-slide' : ''}" data-index="${idx}">
        ${kicker}${heading}${subtitle}${bullets}${notes}
      </section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
${css}
  </style>
</head>
<body>
  <main class="deck" id="deck">
    ${slidesHtml}
  </main>
  <div class="hud">
    <button type="button" id="prevBtn" aria-label="Previous slide">Prev</button>
    <span id="counter">1 / ${slides.length}</span>
    <button type="button" id="nextBtn" aria-label="Next slide">Next</button>
  </div>
  <script>
    (function () {
      const slides = Array.from(document.querySelectorAll('.slide'));
      const counter = document.getElementById('counter');
      let current = 0;
      function show(idx) {
        current = Math.max(0, Math.min(slides.length - 1, idx));
        slides.forEach((el, i) => el.classList.toggle('active', i === current));
        counter.textContent = (current + 1) + ' / ' + slides.length;
      }
      document.getElementById('prevBtn').addEventListener('click', () => show(current - 1));
      document.getElementById('nextBtn').addEventListener('click', () => show(current + 1));
      document.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') show(current + 1);
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') show(current - 1);
      });
    })();
  </script>
</body>
</html>
`;
}

function parseArgs(argv) {
  let inputPath = null;
  let outputPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      inputPath = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--output' && argv[i + 1]) {
      outputPath = argv[i + 1];
      i += 1;
    }
  }
  return { inputPath, outputPath };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { inputPath, outputPath } = parseArgs(process.argv.slice(2));
  if (!inputPath || !outputPath) {
    process.stderr.write('Usage: node fallback_html.mjs --input <outline.json> --output <deck.html>\n');
    process.exit(2);
  }
  const spec = JSON.parse(fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, ''));
  const html = renderFallbackHtml(spec);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, html, 'utf8');
  process.stdout.write(`Generated ${path.resolve(outputPath)} (${spec.slides.length} slides)\n`);
}
