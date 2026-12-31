# SaaS & External CLI Adapters (`gamma`, `canva`, `marp-cli`)

## 1. `marp-cli` (Zero-Login Local CLI)
- **Check**: `node` + `npx` available (from `probe_env.mjs`).
- **Execution**:
  - Write clean Markdown with `marp: true` frontmatter.
  - Export via `npx -y @marp-team/marp-cli deck.md --pptx -o deck.pptx` (or `--pdf` / `--html`).
- **Limitation**: Exported `.pptx` slides are static layouts unless `--pptx-editable` (experimental/LibreOffice-dependent) is explicitly supported and verified.

## 2. `gamma` (Online AI Presentation SaaS)
- **Prerequisites**:
  - Gamma Public REST API (`https://public-api.gamma.app/v1.0`) or official Gamma MCP server, which require a **Pro or higher paid Gamma subscription** and AI credits; OR an authenticated browser session if the current host provides a browser tool.
- **Probe & Behavior**:
  1. Check `probe_env.saas_env.GAMMA_API_KEY` (`true`/`false`), active Gamma MCP tools, or host browser capability.
  2. **If API Key / MCP active**: Confirm credit usage with user before triggering generation job, then poll job and deliver link/export.
  3. **If no API Key/MCP and no browser tool (e.g., terminal-only harness)**:
     - **NEVER pretend Gamma ran.**
     - State clearly which prerequisite is missing (`GAMMA_API_KEY` / Gamma MCP / browser login).
     - Immediately output a **Gamma-ready structured Markdown outline** (card-by-card headers, bullets, and visual prompts ready to paste/import into Gamma) AND offer a 1-step switch to a local renderer (`marp-cli` or `pptx`).

## 3. `canva` (Online Design Platform)
- **Prerequisites**:
  - Canva Connect API (OAuth token / MCP integration) or authenticated browser session.
- **Probe & Behavior**:
  1. Check `probe_env.saas_env.CANVA_ACCESS_TOKEN` or active Canva MCP / plugin.
  2. **If missing**: State the gap honestly, output structured slide-by-slide copy + layout/template specs ready for Canva import, and offer local `.pptx` / `frontend-slides` alternatives.
- **Anti-bot / Login Rule**: If browser automation encounters login walls, 2FA, payment gates, or CAPTCHAs, stop immediately and hand control back to the user.
