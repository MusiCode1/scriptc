#!/usr/bin/env bash
set -euo pipefail

cd "$RUNNER_TEMP/t3"
result=$RUNNER_TEMP/results
entry=apps/server/src/scriptcServe.ts
cli=$GITHUB_WORKSPACE/packages/cli/dist/main.js
export SCRIPTC_LIBNODE="$GITHUB_WORKSPACE/packages/libnode-linux-x64-gnu"
export SCRIPTC_ISLAND_CHECKPOINT=portable SCRIPTC_CHECKER_SERVER=0 SCRIPTC_TIMING=1
export SCRIPTC_FRONTEND_WORKERS=4 SCRIPTC_ISLAND_ROUNDS_TRACE=1 SCRIPTC_EMIT_WORKERS=16
export GOMEMLIMIT=1900MiB GOMAXPROCS=6
export SCRIPTC_REPLAY_STREAM=1 SCRIPTC_COMPARISON_LOG="$result/comparisons.jsonl"
export SCRIPTC_SYNTAX_CACHE=1 SCRIPTC_CACHE_DIR="$RUNNER_TEMP/full-cache"
export SCRIPTC_INCR_LOWERING=1 SCRIPTC_INCR_RECORD_FIRST=1 SCRIPTC_INCR_DURABLE=1
export SCRIPTC_STREAM_MODE=dyn SCRIPTC_ISLAND_SEED="$result/seed.json"
mkdir -m 700 "$SCRIPTC_CACHE_DIR"

printf '%s\n' @cursor/sdk @ff-labs/fff-node ffi-rs koffi playwright-core undici >"$RUNNER_TEMP/seed.txt"
node "$RUNNER_TEMP/experiments/t3-server-run/seed.mjs" "$entry" "$RUNNER_TEMP/seed.txt" >"$SCRIPTC_ISLAND_SEED"
islands=(
  @opencode/protocol @opencode/schema hast-util-to-parse5 micromark-extension-gfm-autolink-literal
  pend property-information retry signal-exit unified yauzl
)

set +e
/usr/bin/time -v -o "$result/time.txt" node --expose-gc --max-old-space-size=16384 "$cli" \
  build "$entry" --npm-static effect --native=effect "${islands[@]/#/--node-island=}" \
  --optimization=dev -o "$RUNNER_TEMP/t3-out" --emit-lowered "$RUNNER_TEMP/t3.sclp" 2>&1 | tee "$result/build.log"
status=("${PIPESTATUS[@]}")
set -e
echo "${status[0]}" >"$result/compiler-exit.txt"
test "${status[1]}" = 0
cat "$result/time.txt"
# The experiment succeeds only with build output or a complete diagnostic report.
if [[ ${status[0]} == 0 ]]; then
  test -s "$RUNNER_TEMP/t3.sclp" && test -x "$RUNNER_TEMP/t3-out" || exit 3
  echo "Server compiled" >>"$GITHUB_STEP_SUMMARY"
else
  test "${status[0]}" = 1
  count=$(grep -Ec ' - error SC[0-9]+:' "$result/build.log")
  grep -Ex "$count errors?\\." "$result/build.log"
  echo "Compiler exited with status 1 and $count errors" >>"$GITHUB_STEP_SUMMARY"
fi
