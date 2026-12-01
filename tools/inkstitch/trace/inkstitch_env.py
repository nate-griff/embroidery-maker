"""Import Ink/Stitch v3.3.0's own Python (lib/...) from the pinned source in .reference/inkstitch.

Import this module before anything from `lib`: it puts the source tree on sys.path and stubs `wx`
(the GUI toolkit, which pip cannot install headless and which the stitch code never calls) with a
dummy module whose every attribute and call returns another dummy.

Local use only (the trace tools); never imported by CI or `npm test`.
"""
import os
import sys
import types

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
INKSTITCH = os.path.join(REPO, ".reference", "inkstitch")

if not os.path.isdir(os.path.join(INKSTITCH, "lib")):
    sys.exit(f"Ink/Stitch source not found at {INKSTITCH}; run scripts/fetch-references.sh")


class _Stub(types.ModuleType):
    def __getattr__(self, name):
        return _Stub(name)

    def __call__(self, *args, **kwargs):
        return _Stub("call")


sys.modules.setdefault("wx", _Stub("wx"))
if INKSTITCH not in sys.path:
    sys.path.insert(0, INKSTITCH)

from lib.svg import PIXELS_PER_MM  # noqa: E402

# One px in mm, as the engine's PX (src/geometry/units.ts).
PX = 25.4 / 96
assert abs(PIXELS_PER_MM * PX - 1) < 1e-15

# The corpus document scale: Ink/Stitch formats the viewBox scale with "%f" (F§0).
CORPUS_PX_PER_MM = 3.779528
