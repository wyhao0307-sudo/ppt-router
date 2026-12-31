#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStripBom } from './route_eval.mjs';

export function validateDeckPlan(plan, options = {}) {
  const errors = [];
  const warnings = [];

  if (!plan || typeof plan !== 'object') {
    return { valid: false, errors: ['Deck plan must be a JSON object'], warnings: [] };
  }
  if (!plan.title || typeof plan.title !== 'string') {
    errors.push('Missing required string field "title"');
  }
  if (typeof plan.editable_pptx !== 'boolean') {
    errors.push('Missing required boolean field "editable_pptx"');
  }
  if (!Array.isArray(plan.slides) || plan.slides.length === 0) {
    errors.push('Field "slides" must be a non-empty array');
    return { valid: false, errors, warnings };
  }

  const baseDir = options.baseDir ? path.resolve(options.baseDir) : process.cwd();
  const seenIndices = new Set();

  for (let i = 0; i < plan.slides.length; i += 1) {
    const slide = plan.slides[i];
    const slideLabel = `slide[${i}]`;
    const idx = slide.index ?? i + 1;
    if (seenIndices.has(idx)) {
      errors.push(`${slideLabel}: duplicate slide index ${idx}`);
    }
    seenIndices.add(idx);

    if (!slide.title || typeof slide.title !== 'string') {
      errors.push(`${slideLabel}: missing slide "title"`);
    }

    const bullets = Array.isArray(slide.bullets) ? slide.bullets : [];
    if (bullets.length > 5) {
      warnings.push(`${slideLabel} (${idx}): ${bullets.length} bullets exceeds recommended max of 5 (density risk)`);
    }
    for (let b = 0; b < bullets.length; b += 1) {
      const text = String(bullets[b] || '');
      if (text.length > 45) {
        warnings.push(`${slideLabel} (${idx}) bullet[${b}]: ${text.length} chars may cause text wrapping overflow`);
      }
    }

    const assets = Array.isArray(slide.assets) ? slide.assets : [];
    for (let a = 0; a < assets.length; a += 1) {
      const asset = assets[a];
      if (!asset?.path || typeof asset.path !== 'string') {
        errors.push(`${slideLabel} asset[${a}]: missing "path"`);
        continue;
      }
      if (!asset.kind) {
        warnings.push(`${slideLabel} asset[${a}]: missing "kind" (chart/diagram/image)`);
      }
      if (options.checkAssets) {
        const resolved = path.isAbsolute(asset.path)
          ? asset.path
          : path.resolve(baseDir, asset.path);
        if (!fs.existsSync(resolved)) {
          errors.push(`${slideLabel} asset[${a}]: missing file on disk "${asset.path}"`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    slide_count: plan.slides.length,
    errors,
    warnings
  };
}

function parseArgs(argv) {
  const opts = { input: null, checkAssets: false, baseDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      opts.input = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--check-assets') {
      opts.checkAssets = true;
    } else if (argv[i] === '--base-dir' && argv[i + 1]) {
      opts.baseDir = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.input) {
    process.stderr.write('Usage: node validate_deck_plan.mjs --input <deck-plan.json> [--check-assets] [--base-dir <dir>]\n');
    process.exit(2);
  }
  const plan = readJsonStripBom(opts.input);
  const report = validateDeckPlan(plan, { checkAssets: opts.checkAssets, baseDir: opts.baseDir || path.dirname(path.resolve(opts.input)) });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.valid ? 0 : 1);
}
