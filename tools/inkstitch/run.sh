#!/usr/bin/env bash
# Usage: run.sh <in.svg> <format> <out>
# Runs the Ink/Stitch CLI (oracle for stitch output). Local use only; CI has no Ink/Stitch.
#
# Ink/Stitch pops a blocking GUI dialog on SVGs without svg version metadata, so
# this script refuses to run on them, and always runs Ink/Stitch headless.
set -euo pipefail
EXPECTED_SVG_VERSION=4

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <in.svg> <format> <out>" >&2
  exit 2
fi
in="$1" format="$2" out="$3"
if ! grep -Eq "<inkstitch:inkstitch_svg_version>${EXPECTED_SVG_VERSION}</inkstitch:inkstitch_svg_version>" "$in"; then
  echo "refusing to run: $in lacks <inkstitch:inkstitch_svg_version>${EXPECTED_SVG_VERSION}</inkstitch:inkstitch_svg_version> (Ink/Stitch would open a blocking dialog). Start from tools/inkstitch/template.svg." >&2
  exit 1
fi
tmp="$(mktemp "${out}.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
env -u DISPLAY -u WAYLAND_DISPLAY "${INKSTITCH:-/opt/inkstitch/bin/inkstitch}" --extension=output --format="$format" "$in" > "$tmp"
# mktemp makes the file 0600; give the output the mode a plain `> "$out"` would have.
chmod "$(printf '%o' $((0666 & ~0$(umask))))" "$tmp"
mv "$tmp" "$out"
trap - EXIT
