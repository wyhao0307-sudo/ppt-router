# PPT Router Repository Instructions

This repository provides the `ppt-router` Agent Skill under `skills/ppt-router/`.

- **Canonical Skill Entry**: [skills/ppt-router/SKILL.md](./skills/ppt-router/SKILL.md)
- **Supported Workflow**:
  1. Diagnose presentation constraints (editability, audience, assets, motion/visual needs, install tolerance).
  2. Probe the local environment with `node skills/ppt-router/scripts/probe_env.mjs`.
  3. Build a 4-layer pipeline (Content -> Visual Assets -> Primary Deck Renderer -> QA) using hard routing rules in `skills/ppt-router/references/routing-matrix.md`.
  4. Enforce **Security Policy A**: never auto-install non-allowlisted external skills; require explicit user confirmation before any allowlisted install.
  5. Run mandatory QA on outputs (`node skills/ppt-router/scripts/pptx_static_qa.mjs <file.pptx>` for `.pptx`).
