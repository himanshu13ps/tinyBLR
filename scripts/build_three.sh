#!/usr/bin/env bash
# Rebuild web/vendor/three.min.js: three.js (MIT) plus the few add-ons the 3D
# view uses, bundled into one ES module. The page itself has no build step;
# this only runs when upgrading three.js.
set -euo pipefail
VERSION="${1:-0.187.0}"
OUT="$(cd "$(dirname "$0")/.." && pwd)/web/vendor/three.min.js"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
npm init -y >/dev/null
npm i --silent "three@$VERSION" esbuild@0.25
cat > entry.js <<'JS'
export * from "three";
export { MapControls } from "three/examples/jsm/controls/MapControls.js";
export { Sky } from "three/examples/jsm/objects/Sky.js";
export { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
export { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
JS
npx esbuild entry.js --bundle --minify --format=esm --legal-comments=inline --outfile="$OUT"
echo "wrote $OUT (three.js $VERSION)"
