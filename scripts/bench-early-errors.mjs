import assert from "node:assert/strict";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import {
  parseSourceFile,
  closeSourceParser,
} from "../packages/compiler/dist/frontend/ts7/source-parser-node.js";
import { parallelEarlyErrors } from "../packages/compiler/dist/frontend/early-errors-node.js";
import { earlyErrorDiagnostics7 } from "../packages/compiler/dist/frontend/early-errors.js";

// Run after pnpm build. Each lane gets fresh trees so the serial walk cannot reuse materialized nodes.
const functions = Number(process.argv[2] ?? 2000);
const text = Array.from(
  { length: functions },
  (_, j) => `function f${j}(x) { const a=x+1;return a*2; }`,
).join("\n");
const files = [];
try {
  for (let i = 0; i < 48; i++) {
    const source = text + (i % 3 === 0 ? "\nfunction outer() { let d; function d() {} }" : "");
    const sf = parseSourceFile(join(process.cwd(), `file${i}.js`), source, "js");
    files.push(sf.file.wire.copyBytes());
  }
} finally {
  closeSourceParser();
}
const { AstFile } = await import("../packages/compiler/dist/frontend/ts7/ast-node.js");
const lanes = [1, 4, 8].filter((n) => n <= availableParallelism());
let baseline;
process.env.SCRIPTC_TIMING = "1";
for (let round = 0; round < 3; round++) {
  for (const workers of lanes) {
    const inputs = files.map(
      (bytes) => new AstFile(bytes, undefined, { writeTargets: true }).sourceFile,
    );
    process.env.SCRIPTC_FRONTEND_WORKERS = String(workers);
    const start = performance.now();
    const result = (workers === 1 ? earlyErrorDiagnostics7 : parallelEarlyErrors)(
      inputs,
      () => true,
    );
    const ms = performance.now() - start;
    assert.equal(result.length, 16);
    baseline ??= result;
    assert.deepEqual(result, baseline);
    console.log(JSON.stringify({ round, workers, ms, functions, diagnostics: result.length }));
  }
  lanes.push(lanes.shift());
}
