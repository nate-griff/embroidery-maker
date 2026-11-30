#!/usr/bin/env bash
# Usage: run.sh <in.svg> <format> <out>
# Runs the Ink/Stitch CLI (oracle for stitch output). Local use only; CI has no Ink/Stitch.
#
# Ink/Stitch pops a blocking GUI dialog on SVGs without svg version metadata, so
# this script refuses to run on them. Prefer running headless:
#   env -u DISPLAY -u WAYLAND_DISPLAY tools/inkstitch/run.sh in.svg dst out.dst
set -euo pipefail
if [ "$#" -ne 3 ]; then
  echo "usage: $0 <in.svg> <format> <out>" >&2
  exit 2
fi
in="$1" format="$2" out="$3"
if ! grep -Eq '<inkstitch:inkstitch_svg_version>[0-9]+</inkstitch:inkstitch_svg_version>' "$in"; then
  echo "refusing to run: $in lacks <inkstitch:inkstitch_svg_version> metadata (Ink/Stitch would open a blocking dialog). Start from tools/inkstitch/template.svg." >&2
  exit 1
fi
exec "${INKSTITCH:-/opt/inkstitch/bin/inkstitch}" --extension=output --format="$format" "$in" > "$out"
