# Deck Plan Handoff Contract (`deck-plan.json`)

Use `deck-plan.json` as the machine-readable handoff between **L1 (Content/Outline)**, **L2 (Visual Assets/Charts)**, and **L3 (Primary Deck Renderer)**.

## Schema

```json
{
  "title": "Q3 Architecture & Growth Review",
  "audience": "business",
  "editable_pptx": true,
  "language": "zh-CN",
  "slides": [
    {
      "index": 1,
      "role": "title",
      "title": "Q3 Architecture & Growth Review",
      "bullets": [],
      "assets": [
        {
          "path": "assets/hero.png",
          "kind": "image",
          "placement": "right-half"
        }
      ],
      "speaker_notes": "Opening framing"
    },
    {
      "index": 2,
      "role": "data",
      "title": "Revenue Grew 42% YoY",
      "bullets": [
        "Core tier contributed 68% of net new ARR",
        "Retention rose from 84% to 91%"
      ],
      "assets": [
        {
          "path": "assets/arr-trend.png",
          "kind": "chart",
          "placement": "right-60"
        }
      ],
      "speaker_notes": "Highlight enterprise expansion"
    }
  ]
}
```

## Validation Gate

Run before handing `deck-plan.json` from L1/L2 to L3:

```bash
node "${SKILL_DIR}/scripts/validate_deck_plan.mjs" --input "<deck-plan.json>" --check-assets --base-dir "<workdir>"
```
