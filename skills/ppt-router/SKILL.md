---
name: ppt-router
description: >-
  Meta-router and multi-tool orchestrator for creating, beautifying, or
  converting presentations, slide decks, and PPT/PPTX files. Use whenever a
  user wants to make a PPT, presentation, slide deck, pitch deck, thesis
  defense, or technical talk, or asks which PPT skill/tool/SaaS (pptx,
  ppt-master, academic-pptx-skill, slidev, marp-cli, frontend-slides,
  visual-explainer, Gamma, Canva) fits best. Probes local capabilities,
  composes 4-layer tool pipelines (outline/content + visual assets/charts +
  deck renderer + QA), enforces Security Policy A before any install, and
  falls back cleanly when dependencies are missing.
---

# PPT Router (`ppt-router`)

Route presentation tasks to the right combination of skills, CLIs, visual asset generators, or SaaS workflows based on **hard user constraints** and **verified machine capabilities**—never guess blindly, and never run unvetted third-party skills automatically.

Retain the directory containing this file as `SKILL_DIR`. Run all bundled scripts using `"${SKILL_DIR}/scripts/..."` rather than assuming CWD.

---

## Step 1: Hard-Constraint Intake (Triage)

Extract these 6 constraints from the user request before touching any downstream tool:

1. **Editability & Delivery Format**: Must it be an editable `.pptx` (for PowerPoint/WPS/colleague edits), or are web HTML / PDF / Slidev / online link acceptable?
2. **Audience & Genre**: Business/exec report, existing `.pptx` beautification/templating, academic thesis/defense, developer code talk, investor pitch, or system architecture explainer?
3. **Existing Assets**: Raw 1-line idea, long source document/paper, data table/metrics, or an existing `.pptx`/brand template?
4. **Visual & Pipeline Needs**: Does the deck need custom illustrations, architecture/flow diagrams, or data charts generated *before* slide assembly?
5. **SaaS Preference**: Did the user explicitly request an online SaaS (`gamma`, `canva`)?
6. **Install Tolerance**: Did the user refuse new installs / offline-only / zero-setup?

**Clarification Gate**: When `!explicit_tool` and `install_tolerance != "none"`, if **editability/format** OR **audience/genre** is missing (`editable_pptx == null || audience == null`), **stop and ask 1 concise multiple-choice question** covering the missing constraint(s) before selecting tools. If `install_tolerance == "none"` AND `editable_pptx == true`, report the conflict explicitly instead of silently installing dependencies.

---

## Step 2: Real Environment Probe

Run the zero-dependency environment probe first (pass `--host-caps` for capabilities you actually possess in this session, such as `browser,image_tool,mcp:gamma,mcp:canva`):

```bash
node "${SKILL_DIR}/scripts/probe_env.mjs" --host-caps "browser,image_tool"
```

Pass `--extra-skill-dir "<path>"` if the host stores skills outside standard roots.

Inspect the JSON output:
- `skills`: exact installed skills found across workspace & global roots, including parsed `description` and `inferred_roles` for dynamic matching
- `runtimes`: `node`, `npx` (uses `npx.cmd` on Windows and verifies executability), `git`, `python` (distinguishes Windows Store stub from real Python), `ffmpeg`
- `renderers`: `soffice` (LibreOffice), `pdftoppm`, `marp`, `slidev`, `playwright`
- `saas_env`: boolean presence only (`true`/`false`) for `GAMMA_API_KEY`, `CANVA_ACCESS_TOKEN` — never read or print secret values
- `capabilities`: `pptx_pixel_qa`, `host_caps_provided`, `browser`, `image_tool`, `mcp_saas`

---

## Step 3: 4-Layer Pipeline Routing & Arbitration

Run deterministic hard-rule matching (or consult [references/routing-matrix.md](./references/routing-matrix.md) and [references/catalog.json](./references/catalog.json)):

```bash
node "${SKILL_DIR}/scripts/route_eval.mjs" --input-file "<constraints.json>" --probe "<probe-json-file>"
```

Compose tasks across **4 layers** so tools collaborate instead of colliding:

| Layer | Role | Cardinality | Examples |
| :--- | :--- | :--- | :--- |
| **L1: Content & Narrative** | Outline, argumentation, slide density | `0..1` | `academic-pptx-skill`, `slide-skill` |
| **L2: Visual Assets & Charts** | Diagrams, charts, custom illustrations generated *before* slide assembly | `0..N` | `image-generator`, `drawio`, `excalidraw-diagram`, `diagram-design`, `chart-visualization`, `data-visualization`, `antv-chart-mcp` |
| **L3: Primary Deck Renderer** | Compiles slides into final artifact | **Strictly `1`** | `pptx`, `ppt-master`, `slidev`, `marp-cli`, `frontend-slides`, `visual-explainer`, `gamma`, `canva`, `fallback-html` |
| **L4: Verification & QA Gate** | Geometry, overflow, build, and visual review | **Mandatory `1`** | `pptx_static_qa.mjs` (+ `soffice`/`pdftoppm` if present), HTML/build check |

**Arbitration Rules**:
- **Never** run two L3 deck renderers simultaneously on the same deck.
- **L1 governs structure & word budget; L2 produces standalone image/SVG/chart assets on disk; L3 lays out slides and embeds L2 outputs; L4 validates the artifact.**
- For **complex multi-tool pipelines** (`L1 + L2 + L3 + L4`), serialize the handoff via `deck-plan.json` (see [references/deck-plan.md](./references/deck-plan.md)) and verify asset paths before L3 rendering:
  ```bash
  node "${SKILL_DIR}/scripts/validate_deck_plan.mjs" --input "<deck-plan.json>" --check-assets
  ```
- If a chosen primary route fails at runtime or hits a missing dependency, fall back cleanly to the `fallback_route` returned by `route_eval.mjs` (or `fallback_html.mjs` when installs are refused).

---

## Step 4: Security Policy A (Gated Discovery & Installs)

Consult [references/install-security.md](./references/install-security.md) before recommending or installing any missing skill/CLI:

1. **Allowlisted entries** (listed in `references/catalog.json` with `allowlisted: true` and `install.type == "git-skill"`):
   - Present repository URL, trust tier, required system dependencies, and target install scope (recommend user-global `-g`, offering workspace-local `.agents/skills/` as an option).
   - **Wait for explicit user confirmation** before running the staged secure installer:
     ```bash
     node "${SKILL_DIR}/scripts/install_allowlisted.mjs" --id "<catalog-id>" --target agents --scope global
     ```
     This clones into an isolated staging directory without running lifecycle scripts, pins the resolved commit SHA, runs `audit_skill.mjs`, and only then copies to the target skill directory.
2. **Non-allowlisted external entries** (discovered via `npx skills find` or web search):
   - **STRICTLY DISPLAY-ONLY**: Show repository URL, stars/installs, and detected dependencies so the user can inspect and install manually. **NEVER auto-install non-allowlisted skills.**
3. **SaaS routes (`gamma`, `canva`)**:
   - Read [references/saas-adapters.md](./references/saas-adapters.md). Never fabricate API execution when keys/MCP/browser are missing; degrade to export-ready structured Markdown + local alternative offer.

---

## Step 5: Execute Pipeline & Mandatory QA Gate

When handing off to an installed Skill (`L1`/`L2`/`L3`), read its `SKILL.md` directly via file read and obey its own load order.

Before delivering any output:
- **If output is `.pptx`**:
  1. Always run:
     ```bash
     node "${SKILL_DIR}/scripts/pptx_static_qa.mjs" "<output.pptx>"
     ```
     Fix any reported out-of-bounds shapes, negative coordinates, empty placeholders, or extreme text-density overflow warnings.
  2. If `soffice` and `pdftoppm` are available, render slides to PNG and inspect visually. If they are missing, **explicitly inform the user upfront** that static XML geometry/density QA passed, while pixel-level font wrapping was not visually rendered due to missing `soffice`/`pdftoppm`.
- **If output is HTML / Slidev / Marp / Fallback HTML**:
  - Verify the generated file(s) exist, are non-empty, and contain expected slide sections without broken local asset paths.
- **If user declined all installs (`fallback-html`)**:
  - Generate an outline JSON and render a self-contained single-file deck with:
    ```bash
    node "${SKILL_DIR}/scripts/fallback_html.mjs" --input "<outline.json>" --output "<deck.html>"
    ```
