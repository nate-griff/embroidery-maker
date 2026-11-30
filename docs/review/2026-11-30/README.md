# Legacy engine review (2026-11-30)

A comparison of the legacy app's stitch output with Ink/Stitch 3.3 on the same heart (fill) and 3 mm ring (satin), plus legacy lettering. It motivated the rebuild spec.

- `cmp_heart_ring.png`: legacy (left) vs Ink/Stitch (right). Legacy has 4,013 stitches and 30 trims; Ink/Stitch has 3,342 stitches, 0 trims and 7 jumps.
- `ring_zoom.png`: the legacy satin snaps to 45° steps.
- `text.png`: legacy lettering at 30, 15 and 8 mm (88 trims).
- `ink.svg`: the Ink/Stitch input used. It lacks the svg version metadata, so Ink/Stitch prompts when opening it.
- `app_plan.json`: the legacy plan records for heart + ring + text, used as the `legacy-sample` test fixture.
