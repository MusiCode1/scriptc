# Full T3 Code server build on a GitHub runner

An experiment that builds the T3 Code server with this compiler on a standard GitHub runner and records where the time and memory go. `.github/workflows/t3-server-run.yml` runs it on a push to `perf/t3-github-run`. The small `smoke` job runs on every push; the full build runs only when the head commit message contains `[full-run]`.

- `t3.patch` applies to MusiCode1/t3code at `73d11e099ea469a4b041d52295228441670bc6a2`.
- `islands.txt` names the packages that run in Node, as an earlier build decided them, so the build does not repeat its first rounds. `seed.mjs` turns them into `SCRIPTC_ISLAND_SEED`.
- `SCRIPTC_STREAM_MODE=dyn` starts the lowering in the stream mode the earlier build ended in.
- `build.sh` runs one build under a memory and CPU sampler with V8's `--prof` log, which survives a killed process. A codegen failure is retried from the file `--emit-lowered` wrote.
