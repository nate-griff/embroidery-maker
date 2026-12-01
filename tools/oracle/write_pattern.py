"""Write a StitchPlan JSON with pyembroidery's writer for the output extension.

Usage: python -I write_pattern.py <plan.json> <out.ext> [settings-json]
Optional settings (e.g. {"trims": true} for JEF) are merged over the defaults.
Plan units are 0.1 mm, y down (see packages/engine/src/plan/types.ts).
"""

import json
import sys

import pyembroidery

COMMANDS = {
    "stitch": pyembroidery.STITCH,
    "jump": pyembroidery.JUMP,
    "trim": pyembroidery.TRIM,
    "color": pyembroidery.COLOR_CHANGE,
    "stop": pyembroidery.STOP,
    "end": pyembroidery.END,
}


def main(plan_path, out_path, extra=None):
    with open(plan_path) as f:
        plan = json.load(f)
    pattern = pyembroidery.EmbPattern()
    for t in plan.get("threads", []):
        thread = pyembroidery.EmbThread()
        r, g, b = t["rgb"]
        thread.set_color(r, g, b)
        if t.get("name"):
            thread.description = t["name"]
        if t.get("brand"):
            thread.brand = t["brand"]
        if t.get("catalog"):
            thread.catalog_number = t["catalog"]
        pattern.add_thread(thread)
    for r in plan["records"]:
        pattern.add_stitch_absolute(COMMANDS[r["cmd"]], r["x"], r["y"])
    if plan.get("name"):
        pattern.add_metadata("name", plan["name"])
    settings = None
    if out_path.lower().endswith(".pes"):
        # pyembroidery defaults to PES v1 (PEC palette colors only); the engine writes v6.
        settings = {"version": 6}
    if extra:
        settings = {**(settings or {}), **extra}
    pyembroidery.write(pattern, out_path, settings)
    return 0


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        sys.stderr.write("usage: write_pattern.py <plan.json> <out.ext> [settings-json]\n")
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]) if len(sys.argv) == 4 else None))
