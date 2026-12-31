# Routing Matrix & 4-Layer Pipeline Composition Rules

## 1. Hard Decision Rules (Ordered Top-to-Bottom, No Static Scoring Weights)

1. **Conflicting Constraints (`install_tolerance == "none"` AND `editable_pptx == true`)**:
   - Return `status: "conflict"` explaining that editable `.pptx` requires local Python/`.pptx` tooling, and offer two explicit choices: allow gated install/runtime, or relax editability to `fallback-html`.
2. **Zero-Install Constraint (`install_tolerance == "none"` AND `editable_pptx != true`)**:
   - L3 = `fallback-html` (`scripts/fallback_html.mjs`).
   - Fallback if Node missing: structured Markdown slide deck directly in response.
3. **Missing Critical Constraints (`!explicit_tool` AND `(editable == null || audience == null)`)**:
   - Do **not** guess a renderer. Return `status: "needs_clarification"` with 1 focused question asking for whichever constraint(s) are missing:
     1) Do you need an editable `.pptx` file, or are web HTML / PDF fine?
     2) Who is the audience / what style (business report, academic defense, developer talk, or pitch)?
3. **Explicit SaaS Request (`explicit_tool` in `["gamma", "canva"]`)**:
   - L3 = requested SaaS (`gamma` or `canva`).
   - Check `probe_env` for API key env var (`GAMMA_API_KEY` / `CANVA_ACCESS_TOKEN`), MCP tool, or browser capability.
   - If all missing: set `degradation_mode = "structured_markdown_outline"` + offer `fallback_route = "marp-cli"` (or `"pptx"` if `.pptx` requested).
4. **Existing `.pptx` Beautification / Template Filling (`has_existing_pptx || has_template`)**:
   - L3 = `ppt-master` (preferred if installed/allowlisted) -> fallback `pptx`.
   - L1 = `slide-skill` (if installed, for density pruning).
   - L4 = `pptx_static_qa` (+ pixel render if `soffice` + `pdftoppm` found).
5. **Academic Defense / Thesis / Research Talk (`audience == "academic"`)**:
   - L1 = `academic-pptx-skill` (narrative & evidence chain).
   - L3 = `pptx` (if `editable_pptx` or unspecified file delivery) or `ppt-master`; fallback `marp-cli` if `.pptx` not mandatory.
   - L2 = attach `chart-visualization` / `diagram-design` when data charts or architecture diagrams are needed.
   - L4 = `pptx_static_qa`.
6. **Developer Code Talk / Technical Deep-Dive (`audience == "developer"` AND `!editable_pptx`)**:
   - L3 = `slidev` (if interactive code stepping / Vue / animations needed and `node`/`npx` present) -> fallback `marp-cli`.
   - L2 = attach `diagram-design` or `drawio` if system/architecture diagrams requested.
   - L4 = `html-build-qa`.
7. **System Architecture / Code Diff Explainer (`audience == "explainer"` AND `!editable_pptx`)**:
   - L3 = `visual-explainer` -> fallback `marp-cli` or `fallback-html`.
8. **High-Motion Pitch / Visual Narrative (`audience == "pitch"` AND `!editable_pptx`)**:
   - L3 = `frontend-slides` -> fallback `fallback-html`.
   - L2 = attach `image-generator` if custom hero imagery requested and host supports it.
9. **Business / General Editable `.pptx` (`editable_pptx == true` OR `audience == "business"`)**:
   - L1 = `slide-skill` (anti-text-wall discipline, if installed).
   - L2 = attach `chart-visualization` / `data-visualization` when metrics/charts are mentioned; attach `diagram-design` / `drawio` when workflows/architecture are mentioned; attach `image-generator` when custom imagery is requested and supported.
   - L3 = `pptx` (standard new deck/data deck) or `ppt-master` (high-polish / brand template).
   - L4 = `pptx_static_qa` (+ pixel render if `soffice` + `pdftoppm` present).
10. **Generic Markdown Quick Deck (`format == "markdown"` OR quick non-editable PDF/HTML)**:
    - L3 = `marp-cli` -> fallback `fallback-html`.

---

## 2. Multi-Tool Pipeline Execution Order

When a route composes multiple layers (`L1 + L2 + L3 + L4`):
1. **L1 runs first** to lock slide count, narrative flow, and per-slide word caps into an outline file (`outline.md` / `outline.json`).
2. **L2 runs second** (parallelizable per asset) to generate standalone `.png` / `.svg` figures saved under a known `assets/` folder before slide assembly.
3. **L3 runs third** (strictly ONE primary deck renderer) consuming L1's outline and embedding L2's generated assets.
4. **L4 runs last** as the mandatory QA gate before user delivery.

**Conflict Rule**: Two L3 renderers may **never** be active together. If L1 instructions and L3 syntax instructions collide on visual styling, **L1 owns content/structure and L3 owns geometry/file serialization**.
