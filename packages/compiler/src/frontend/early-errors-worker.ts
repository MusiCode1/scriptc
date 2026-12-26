import { workerData } from "node:worker_threads";
import type { EarlyErrorJob, EarlyErrorReply } from "./early-errors-node.js";
import { earlyErrorDiagnostics7 } from "./early-errors.js";
import { AstFile } from "./ts7/ast-node.js";

const { files, port, ready } = workerData as EarlyErrorJob;
try {
  const reply: EarlyErrorReply = files.map(({ index, bytes, writeTargets, moduleCode }) => {
    const tree = new AstFile(bytes, undefined, { writeTargets });
    return { index, diagnostics: earlyErrorDiagnostics7([tree.sourceFile], () => moduleCode) };
  });
  port.postMessage(reply);
} finally {
  Atomics.store(ready, 0, 1);
  Atomics.notify(ready, 0);
  port.close();
}
