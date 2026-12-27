import { workerData } from "node:worker_threads";
import type { ScrDiagnostic } from "../diagnostics/diagnostic.js";
import type {
  EarlyErrorBatch,
  EarlyErrorReply,
  EarlyErrorWorkerData,
} from "./early-errors-node.js";
import { earlyErrorDiagnostics7 } from "./early-errors.js";
import { AstFile } from "./ts7/ast-node.js";

const { port, ready } = workerData as EarlyErrorWorkerData;
const MAX_REPLY_BYTES = 1024 * 1024;
port.on("message", ({ start, files }: EarlyErrorBatch) => {
  const started = performance.now();
  let state = -1;
  try {
    const diagnostics: ScrDiagnostic[] = [];
    for (const { bytes, writeTargets, moduleCode } of files) {
      const tree = new AstFile(bytes, undefined, { writeTargets });
      for (const diagnostic of earlyErrorDiagnostics7([tree.sourceFile], () => moduleCode))
        diagnostics.push(diagnostic);
    }
    const json = JSON.stringify(diagnostics);
    const bytes = Buffer.byteLength(json);
    if (bytes > MAX_REPLY_BYTES) return;
    const reply: EarlyErrorReply = { start, json, bytes, workMs: performance.now() - started };
    port.postMessage(reply);
    state = 1;
  } finally {
    Atomics.store(ready, 0, state);
    Atomics.notify(ready, 0);
    if (state !== 1) port.close();
  }
});
