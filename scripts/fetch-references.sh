#!/usr/bin/env bash
# Clone pinned reference sources into .reference/ (gitignored).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .reference
[ -d .reference/inkstitch ] || git clone --depth 1 --branch v3.3.0 https://github.com/inkstitch/inkstitch .reference/inkstitch
[ -d .reference/pyembroidery ] || git clone --depth 1 --branch 1.5.1 https://github.com/EmbroidePy/pyembroidery .reference/pyembroidery
