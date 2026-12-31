# Presentation QA Gate Specification

## 1. `.pptx` Verification Protocol

Layout overflow and overlapping text boxes are the #1 failure mode in generated `.pptx` decks.

### Mandatory Layer A: Static XML Geometry & Density Check
Always run on any generated or edited `.pptx`:
```bash
node "${SKILL_DIR}/scripts/pptx_static_qa.mjs" "<path/to/deck.pptx>"
```
This checks every slide XML inside the `.pptx` archive for:
- Slide count > 0 and valid XML structure
- Negative shape coordinates (`x < 0` or `y < 0`) across shapes, pictures, `<p:graphicFrame>` (tables/charts), and affine-mapped `<p:grpSp>` grouped elements
- Out-of-bounds shapes (`x + cx > slideWidth` or `y + cy > slideHeight`)
- Empty placeholder boxes left unfilled (e.g., `"Click to add title"`)
- Per-paragraph (`<a:p>`) CJK/Latin weighted line-wrap overflow risk
- Significant 2D AABB bounding-box overlaps between text-bearing shapes on the same slide

### Recommended Layer B: Pixel-Level Visual Inspection
- If `probe_env` found **both `soffice` (LibreOffice) and `pdftoppm`**:
  1. Convert `.pptx` -> `.pdf` via `soffice --headless --convert-to pdf`
  2. Convert `.pdf` -> `.png` via `pdftoppm -png -r 150`
  3. Inspect rendered slide images for clipping, overlap, and contrast.
- If `soffice` or `pdftoppm` is **missing** (common on fresh Windows/macOS machines):
  - **Do NOT claim visual layout was verified.**
  - Report Layer A static XML QA results honestly and state explicitly: *"Pixel rendering check skipped (`soffice`/`pdftoppm` not installed); inspect slides in PowerPoint/LibreOffice for font-wrapping subtleties."*

## 2. HTML / Slidev / Marp QA Protocol
- Verify output file(s) exist and size > 0 bytes.
- Verify no broken relative image/CSS asset references (all referenced `assets/*` files exist on disk).
- Check slide count matches the L1 outline.
