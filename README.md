# PPT Router (`ppt-router`)

An open **PPT & Presentation Meta-Router** skill and multi-host plugin that diagnoses presentation requirements, probes the local machine's actual capabilities, composes **multi-tool pipelines** (content/outline + visual assets/charts + deck renderer + QA), enforces strict supply-chain security, and routes execution—with a zero-dependency HTML fallback when external installs are declined.

---

## Host Support Matrix (Verified Truthfully)

| Tier | Host / Harness | Status | Discovery Path / Mechanism | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1** | **Antigravity (Windows)** | Verified | Root `plugin.json` + `skills/ppt-router/` | Local scripts, `probe_env.mjs`, `route_eval.mjs`, `audit_skill.mjs`, `pptx_static_qa.mjs`, `fallback_html.mjs`, and `install.mjs` tested. |
| **Tier 2** | **Claude Code** | Spec-compliant (untested here) | `.claude-plugin/plugin.json` or `~/.claude/skills/ppt-router/` | Follows Claude Code plugin/skill layout; verify tool permissions on target machine. |
| **Tier 2** | **Codex / Generic `AGENTS.md` Harnesses** | Spec-compliant (untested here) | `AGENTS.md` + `.agents/skills/ppt-router/` | Standard Agent Skills format; requires shell access for helper scripts. |
| **Tier 2** | **WorkBuddy / CodeBuddy** | Spec-compliant (untested here) | `~/.codebuddy/skills/ppt-router/` or `.workbuddy/skills/` | Standard `SKILL.md` frontmatter and directory layout. |
| **Tier 2** | **Cursor** | Spec-compliant (untested here) | `~/.cursor/skills/ppt-router/` or `.cursor/skills/` | Standard `SKILL.md` directory; verify local script execution policy. |
| **Tier 3** | **Read-only / No-shell Harnesses** | Degraded | `SKILL.md` + `references/` only | Can perform routing diagnosis and outline generation; cannot run local probe, CLI tools, or `.pptx` QA scripts. |

---

## Architecture: 4-Layer Multi-Tool Pipeline

Instead of forcing one monolithic tool to do everything, `ppt-router` composes workflows across four layers while preventing same-layer renderer conflicts:

1. **Layer 1 — Content & Narrative Structure** *(optional, at most 1)*
   - e.g., `academic-pptx-skill` (thesis/defense evidence chain), `slide-skill` (Kapterev anti-text-wall & density constraints)
2. **Layer 2 — Visual Assets, Charts & Diagrams** *(optional, 0..N)*
   - e.g., `image-generator` (custom illustrations), `drawio` / `excalidraw-diagram` / `diagram-design` (architecture & flowcharts), `chart-visualization` / `data-visualization` / `antv-chart-mcp` (data charts)
3. **Layer 3 — Primary Deck Renderer** *(required, strictly 1 primary engine)*
   - Editable `.pptx`: `pptx`, `ppt-master`
   - Code / Markdown decks: `slidev`, `marp-cli`
   - Interactive / Visual HTML: `frontend-slides`, `visual-explainer`
   - Online SaaS *(credential/browser gated)*: `gamma`, `canva`
   - Zero-install fallback: `fallback_html.mjs`
4. **Layer 4 — Verification & QA Gate** *(mandatory)*
   - `.pptx`: `scripts/pptx_static_qa.mjs` (XML bounding-box overflow, empty placeholder, text-density checks) + LibreOffice (`soffice`) & `pdftoppm` visual rendering when installed (explicitly warns upfront if pixel rendering is unavailable)
   - HTML / Marp / Slidev: output existence, non-empty verification, build/render check

---

## Installation

### Option 1: Via `npx skills` (Open Agent Skills Standard)
```bash
npx skills add wyhao0307-sudo/ppt-router
```

### Option 2: Cross-Host Local Installer (No Symlinks, Windows-Safe)
```bash
# Preview target paths first
node scripts/install.mjs --dry-run

# Install to global .agents/skills (default)
node scripts/install.mjs --target agents --scope global

# Install for Claude Code / WorkBuddy / Cursor
node scripts/install.mjs --target claude --scope global
node scripts/install.mjs --target workbuddy --scope global
node scripts/install.mjs --target cursor --scope global
```

### Option 3: Antigravity Plugin
Register this repository directory via `plugins.json` or place it under `~/.gemini/config/plugins/ppt-router`.

---

## Security Policy (Policy A: Allowlist + Audit + No Blind Auto-Install)

- **Allowlisted sources only** may be offered for user-confirmed installation (with explicit repo, trust tier, runtime dependencies, and commit/tag pin).
- **Non-allowlisted external results** from `npx skills find` or web search are **strictly display-only**: the router shows repository URL, stars/installs, and required dependencies, and **never** runs automatic installation.
- All staged/downloaded skills can be pre-checked with `node skills/ppt-router/scripts/audit_skill.mjs <path>`.

---

## Local Verification & Tests

Run the built-in Node.js (`>= 18`) test suite with zero external dependencies:

```bash
node --test tests/*.test.mjs
```

Probe your current environment:

```bash
node skills/ppt-router/scripts/probe_env.mjs
```
