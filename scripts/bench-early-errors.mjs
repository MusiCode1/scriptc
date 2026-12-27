import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Run after pnpm build. A fresh process in each lane isolates process peak RSS and AST caches.
const functions = Number(process.argv[2] ?? 300);
if (process.argv[3] === "sample") {
  const { parseSourceFile, closeSourceParser } =
    await import("../packages/compiler/dist/frontend/ts7/source-parser-node.js");
  const { AstFile } = await import("../packages/compiler/dist/frontend/ts7/ast-node.js");
  const { parallelEarlyErrors } =
    await import("../packages/compiler/dist/frontend/early-errors-node.js");
  const text = Array.from(
    { length: functions },
    (_, j) => `function f${j}(x) { const a=x+1;return a*2; }`,
  ).join("\n");
  const files = [];
  try {
    for (let i = 0; i < 48; i++) {
      const source = text + (i % 3 === 0 ? "\nfunction outer() { let d; function d() {} }" : "");
      const sf = parseSourceFile(join(process.cwd(), `file${i}.js`), source, "js");
      files.push(
        new AstFile(sf.file.wire.copyBytes(), undefined, { writeTargets: true }).sourceFile,
      );
    }
  } finally {
    closeSourceParser();
  }
  const rssBefore = process.memoryUsage.rss();
  const cpuBefore = process.cpuUsage();
  const start = performance.now();
  const diagnostics = parallelEarlyErrors(files, () => true);
  const ms = performance.now() - start;
  const cpu = process.cpuUsage(cpuBefore);
  console.log(
    JSON.stringify({ ms, cpu, rssBefore, peakRssKiB: process.resourceUsage().maxRSS, diagnostics }),
  );
} else {
  const lanes = [1, 2, 4].filter((n) => n <= availableParallelism());
  console.log(
    JSON.stringify({
      node: process.version,
      availableParallelism: availableParallelism(),
      lanes,
      functions,
    }),
  );
  let baseline;
  for (let round = 0; round < 3; round++) {
    for (const workers of lanes) {
      const run = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), String(functions), "sample"],
        {
          encoding: "utf8",
          env: { ...process.env, SCRIPTC_FRONTEND_WORKERS: String(workers), SCRIPTC_TIMING: "1" },
        },
      );
      assert.equal(run.status, 0, run.stderr);
      const { diagnostics, ...metrics } = JSON.parse(run.stdout);
      assert.equal(diagnostics.length, 16);
      baseline ??= diagnostics;
      assert.deepEqual(diagnostics, baseline);
      const line = run.stderr.split("\n").find((text) => text.startsWith("scriptc early-errors {"));
      const scheduling =
        line === undefined ? null : JSON.parse(line.slice("scriptc early-errors ".length));
      if (workers > 1) assert.equal(scheduling?.workers, workers, run.stderr);
      console.log(JSON.stringify({ round, workers, ...metrics, scheduling }));
    }
    lanes.push(lanes.shift());
  }
}
