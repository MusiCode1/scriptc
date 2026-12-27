#!/usr/bin/env bash
# build.sh <project dir> <entry> <name> [scriptc options...]
# SEED names a file of packages to start with in Node, one per line.
# Writes logs, the lowered program and the executable under $OUT.
set -uo pipefail
project=$1 entry=$2 name=$3
shift 3
cli=$GITHUB_WORKSPACE/packages/cli/dist/main.js
mkdir -p "$OUT/logs" "$OUT/prof" "$OUT/bin" "$OUT/cache"
export SCRIPTC_CACHE_DIR=$OUT/cache SCRIPTC_CHECKER_SERVER=0 SCRIPTC_TIMING=1
export SCRIPTC_ISLAND_ROUNDS_TRACE=1 SCRIPTC_ISLAND_CHECKPOINT=portable SCRIPTC_EMIT_WORKERS=3
export SCRIPTC_LIBNODE=$GITHUB_WORKSPACE/packages/libnode-linux-x64-gnu
cd "$project"
if [ -n "${SEED:-}" ]; then
  node "$GITHUB_WORKSPACE/experiments/t3-server-run/seed.mjs" "$entry" "$SEED" >"$OUT/logs/$name-seed.json" || exit 1
  cat "$OUT/logs/$name-seed.json"
  export SCRIPTC_ISLAND_SEED=$OUT/logs/$name-seed.json
fi

# Every 10 seconds: memory, swap, and the CPU seconds and size of the largest processes.
(
  start=$SECONDS
  while :; do
    awk -v t=$((SECONDS - start)) '/^(MemAvailable|SwapFree|SwapTotal)/{v[$1]=int($2/1024)}
      END{printf "t=%ds avail=%dMB swap=%dMB |", t, v["MemAvailable:"], v["SwapTotal:"]-v["SwapFree:"]}' /proc/meminfo
    ps -eo rss=,cputimes=,pid=,comm= --sort=-rss | head -5 |
      awk '{printf " %s(%s) rss=%dMB cpu=%ss;", $4, $3, $1/1024, $2}'
    awk '/^full/{print " psi_full="$2}' /proc/pressure/memory 2>/dev/null || echo
    sleep 10
  done
) >"$OUT/logs/$name-sampler.log" 2>&1 &
sampler=$!

run() { # run <label> <time limit> <args...>
  local label=$1 limit=$2
  shift 2
  /usr/bin/time -v -o "$OUT/logs/$name-$label-time.log" timeout --kill-after=60 "$limit" \
    node --max-old-space-size=24576 --prof --prof-sampling-interval=10000 \
    --logfile="$OUT/prof/$name-$label.log" "$cli" build "$entry" --optimization=dev \
    "$@" -o "$OUT/bin/$name" 2>&1 | while IFS= read -r line; do
    printf '%s %s\n' "$(date -u +%H:%M:%S)" "$line"
  done | tee "$OUT/logs/$name-$label.log" | cut -c1-600
  return "${PIPESTATUS[0]}"
}
run build "${LIMIT:-285m}" "$@" --emit-lowered "$OUT/$name.sclp"
rc=$?
echo "build exit code: $rc"
if [ "$rc" != 0 ] && [ -s "$OUT/$name.sclp" ]; then
  echo "retrying codegen from the lowered program"
  run codegen 40m "$@" --from-lowered "$OUT/$name.sclp"
  rc=$?
  echo "codegen exit code: $rc"
fi
kill "$sampler"
if [ "$rc" = 0 ] && [ ! -x "$OUT/bin/$name" ]; then
  echo "the compiler reported success without an executable"
  rc=1
fi
exit "$rc"
