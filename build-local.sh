#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
HERE=$(cd "$(dirname "$0")" && pwd)
BUILD="$HERE/.build"
for required in \
  "$ROOT/ousif-connector-core/src/server.js" \
  "$ROOT/ousif-console/dist/index.html" \
  "$ROOT/ousif-adapter-dji/src/index.js" \
  "$ROOT/ousif-adapter-ugv/src/index.js" \
  "$ROOT/ousif-adapter-robot/src/index.js"; do
  if [ ! -f "$required" ]; then
    echo "Missing $required. Run the console production build before packaging." >&2
    exit 1
  fi
done
rm -rf "$BUILD"
mkdir -p "$BUILD/adapters" "$BUILD/public"
cp "$ROOT/ousif-connector-core/package.json" "$ROOT/ousif-connector-core/Dockerfile" "$BUILD/"
cp -R "$ROOT/ousif-connector-core/src" "$BUILD/src"
cp -R "$ROOT/ousif-console/dist/." "$BUILD/public/"
cp "$ROOT/ousif-adapter-dji/src/index.js" "$BUILD/adapters/dji-cloud.js"
cp "$ROOT/ousif-adapter-ugv/src/meituan-delivery.js" "$BUILD/adapters/meituan-delivery.js"
cp "$ROOT/ousif-adapter-robot/src/agibot-aimrt.js" "$BUILD/adapters/agibot-aimrt.js"
cp "$ROOT/ousif-adapter-robot/src/agibot-d1-ultra.js" "$BUILD/adapters/agibot-d1-ultra.js"
node "$HERE/smoke-adapters.mjs" "$BUILD/adapters"
echo "Build context ready: $BUILD"
