"""Read an embroidery file with pyembroidery and print it as JSON.

Usage: python -I read_pattern.py <file> [settings-json]
Output: {"records": [[x, y, cmd], ...], "threads": ["#rrggbb", ...],
         "counts": {stitch, jump, trim, color, end}, "bounds": [x0, y0, x1, y1]}
Units are 0.1 mm with pyembroidery's y-down convention.
"""

import json
import sys

import pyembroidery

NAMES = {
    pyembroidery.STITCH: "stitch",
    pyembroidery.JUMP: "jump",
    pyembroidery.TRIM: "trim",
    pyembroidery.COLOR_CHANGE: "color",
    pyembroidery.STOP: "stop",
    pyembroidery.END: "end",
}


def num(v):
    f = float(v)
    return int(f) if f == int(f) else f


def main(path, settings=None):
    pattern = pyembroidery.read(path, settings)
    if pattern is None:
        sys.stderr.write("pyembroidery could not read %s\n" % path)
        return 1
    records = []
    counts = {"stitch": 0, "jump": 0, "trim": 0, "color": 0, "end": 0}
    for x, y, cmd in pattern.stitches:
        name = NAMES.get(cmd & pyembroidery.COMMAND_MASK)
        if name is None:
            continue  # SEQUIN, NEEDLE_SET etc. are not part of the plan model
        records.append([num(x), num(y), name])
        if name in counts:
            counts[name] += 1
    threads = [t.hex_color() for t in pattern.threadlist]
    bounds = [num(v) for v in pattern.bounds()]
    json.dump(
        {"records": records, "threads": threads, "counts": counts, "bounds": bounds},
        sys.stdout,
    )
    return 0


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.stderr.write("usage: read_pattern.py <file> [settings-json]\n")
        sys.exit(2)
    sys.exit(main(sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) == 3 else None))
