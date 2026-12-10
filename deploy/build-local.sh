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
  "$ROOT/ousif-adapter-robot/src/index.js" \
  "$ROOT/ousif-risk-reduction/src/index.js"; do
  if [ ! -f "$required" ]; then
    echo "Missing $required. Run the console production build before packaging." >&2
    exit 1
  fi
done
node -e "const fs=require('fs'); const html=fs.readFileSync(process.argv[1],'utf8'); const dockerfile=fs.readFileSync(process.argv[2],'utf8'); if(!html.includes('src=\"/ousif-lab/assets/')) throw new Error('Console must be built with VITE_BASE=/ousif-lab/ (use MSYS_NO_PATHCONV=1 on Windows Git Bash).'); if(!dockerfile.includes('COPY vendor ./vendor')) throw new Error('Dockerfile must package the risk-reduction vendor module.'); console.log('Deployment base and vendor COPY verified.');" "$ROOT/ousif-console/dist/index.html" "$ROOT/ousif-connector-core/Dockerfile"
rm -rf "$BUILD"
mkdir -p "$BUILD/adapters" "$BUILD/public" "$BUILD/vendor/risk-reduction"
cp "$ROOT/ousif-connector-core/package.json" "$ROOT/ousif-connector-core/Dockerfile" "$BUILD/"
cp -R "$ROOT/ousif-connector-core/src" "$BUILD/src"
cp -R "$ROOT/ousif-risk-reduction/src/." "$BUILD/vendor/risk-reduction/"
for module in "$BUILD"/vendor/risk-reduction/*.js; do node --check "$module"; done
(cd "$BUILD/vendor/risk-reduction" && node --input-type=module -e "const risk = await import('./index.js'); const insurance = await import('./insurance-platform.js'); if (typeof risk.RiskReductionService !== 'function' || typeof insurance.InsurancePlatformService !== 'function') throw new Error('Packaged risk or insurance module export is missing');")
cp -R "$ROOT/ousif-console/dist/." "$BUILD/public/"
cp "$ROOT/ousif-adapter-dji/src/index.js" "$BUILD/adapters/dji-cloud.js"
cp "$ROOT/ousif-adapter-ugv/src/meituan-delivery.js" "$BUILD/adapters/meituan-delivery.js"
cp "$ROOT/ousif-adapter-robot/src/agibot-aimrt.js" "$BUILD/adapters/agibot-aimrt.js"
cp "$ROOT/ousif-adapter-robot/src/agibot-d1-ultra.js" "$BUILD/adapters/agibot-d1-ultra.js"
node "$HERE/smoke-adapters.mjs" "$BUILD/adapters"
echo "Build context ready: $BUILD"
