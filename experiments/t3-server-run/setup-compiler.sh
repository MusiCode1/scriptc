#!/usr/bin/env bash
# Builds the checked-out compiler and gives it the published 0.6.0 native packs.
set -euo pipefail
repo=$GITHUB_WORKSPACE
mkdir -p "$RUNNER_TEMP/packs" "$RUNNER_TEMP/pnpm11"
npm i -g --prefix "$RUNNER_TEMP/pnpm11" pnpm@11.1.3 >/dev/null
(cd "$RUNNER_TEMP/packs" && echo '{"private":true}' >package.json &&
  npm i --ignore-scripts --no-audit --no-fund scriptc@0.6.0 @scriptc/libnode-linux-x64-gnu@0.6.0) &
packs=$!
cd "$repo"
export PATH="$RUNNER_TEMP/pnpm11/bin:$PATH"
"$RUNNER_TEMP/pnpm11/bin/pnpm" install --frozen-lockfile --ignore-scripts
"$RUNNER_TEMP/pnpm11/bin/pnpm" build
wait "$packs"
from=$RUNNER_TEMP/packs/node_modules/@scriptc
cp -a "$from/llvm-linux-x64-gnu/bin" packages/llvm-linux-x64-gnu/
cp -a "$from"/runtime-linux-x64-gnu/{artifacts,runtime-pack.json} packages/runtime-linux-x64-gnu/
cp -a "$from"/libnode-linux-x64-gnu/{libnode.so.137,libscr_node_bridge.so,manifest.json} packages/libnode-linux-x64-gnu/
node packages/cli/dist/main.js --version
