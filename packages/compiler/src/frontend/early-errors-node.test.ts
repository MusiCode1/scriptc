import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cachedEarlyErrors,
  earlyErrorBatchEnd,
  scanEarlyErrorsInWorkers,
} from "./early-errors-node.js";
import { earlyErrorDiagnostics7 } from "./early-errors.js";
import { closeSourceParser, parseSourceFile } from "./ts7/source-parser-node.js";

const workerSource = `
  import { workerData } from "node:worker_threads";
  const { port, ready } = workerData;
  port.on("message", ({ start, files }) => {
    setTimeout(() => {
      finishBatch(start, files);
    }, start === 0 ? 50 : 0);
  });
  function respond(start, json) {
    port.postMessage({ start, json, bytes: Buffer.byteLength(json), workMs: 1 });
    Atomics.store(ready, 0, 1);
    Atomics.notify(ready, 0);
  }
`;

function workerUrl(finishBatch: string): URL {
  return new URL(`data:text/javascript,${encodeURIComponent(workerSource + finishBatch)}`);
}

const activePorts = () =>
  process.getActiveResourcesInfo().filter((resource) => resource === "MessagePort").length;

async function expectPortsReleased(before: number) {
  for (let attempt = 0; attempt < 50 && activePorts() > before; attempt++) await delay(10);
  expect(activePorts()).toBe(before);
}

afterAll(closeSourceParser);
// A port may close before the worker exits. The next scan stays serial until exit.
const exits: Promise<number>[] = [];
beforeEach(() => {
  const terminate = Worker.prototype.terminate;
  vi.spyOn(Worker.prototype, "terminate").mockImplementation(function (this: Worker) {
    const exit = terminate.call(this);
    exits.push(exit);
    return exit;
  });
});
afterEach(async () => {
  await Promise.all(exits.splice(0));
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("caps a batch by file count and wire bytes without skipping a file", () => {
  const mb = 1024 * 1024;
  const sizes = [mb, 3 * mb, 2 * mb, 2 * mb, 5 * mb];
  expect(earlyErrorBatchEnd(sizes, 0, 1)).toBe(1);
  expect(earlyErrorBatchEnd(sizes, 0, 8)).toBe(2);
  expect(earlyErrorBatchEnd(sizes, 2, 8)).toBe(4);
  expect(earlyErrorBatchEnd(sizes, 4, 8)).toBe(4);
});

test("keeps oversized input on the caller without copying its AST", () => {
  const files = ["/large.js", "/small.js"].map((path) =>
    parseSourceFile(path, "function f() { let x; function x() {} }", "js"),
  );
  const wire = files[0]!.file.wire;
  vi.spyOn(wire, "byteLength", "get").mockReturnValue(4 * 1024 * 1024 + 1);
  const copy = vi.spyOn(wire, "copyBytes");
  const result = scanEarlyErrorsInWorkers(files, () => true, 2, workerUrl(""));
  expect(result).toEqual(earlyErrorDiagnostics7(files, () => true));
  expect(result).toHaveLength(2);
  expect(copy).not.toHaveBeenCalled();
});

test("drains a later reply only after the earlier batch and reuses the slots", async () => {
  const files = Array.from({ length: 19 }, (_, i) =>
    parseSourceFile(`/file${i}.js`, "const n=1", "js"),
  );
  const url = workerUrl(`
    function finishBatch(start, files) {
      respond(start, JSON.stringify(files.map((file, offset) => ({
        code: "SC0005", message: String(start + offset),
        loc: { file: "x.js", start: 0, end: 0 },
      }))));
    }
  `);
  const before = activePorts();
  const result = scanEarlyErrorsInWorkers(files, () => true, 2, url);
  expect(result.map((diag) => diag.message)).toEqual(files.map((_, i) => String(i)));
  await expectPortsReleased(before);
});

test.each([
  ["failed", `Atomics.store(ready, 0, -1); Atomics.notify(ready, 0);`, 10_000],
  ["timeout", `process.exit(17);`, 500],
  ["missing early error reply", `respond(start + 1, "[]");`, 10_000],
  ["invalid early error reply", `respond(start, '"unexpected"');`, 10_000],
] as const)(
  "recomputes serially and closes ports after a worker %s",
  async (message, fail, timeout) => {
    const files = Array.from({ length: 3 }, (_, i) =>
      parseSourceFile(`/broken${i}.js`, "function f() { let x; function x() {} }", "js"),
    );
    const expected = earlyErrorDiagnostics7(files, () => true);
    expect(expected).toHaveLength(3);
    const url = workerUrl(`
    function finishBatch(start) {
      if (start === 0) {
        respond(start, JSON.stringify([{ code: "SC0005", message: "discard me", loc: { file: "x.js", start: 0, end: 0 } }]));
        return;
      }
      ${fail}
    }
  `);
    vi.stubEnv("SCRIPTC_TIMING", "1");
    const log = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const before = activePorts();
    expect(scanEarlyErrorsInWorkers(files, () => true, 2, url, timeout)).toEqual(expected);
    expect(log.mock.calls.flat().join("")).toContain(message);
    await expectPortsReleased(before);
  },
);

test("cached clean scripts are checked again after a source or module-mode change", () => {
  const root = mkdtempSync(join(tmpdir(), "scriptc-early-"));
  try {
    const check = cachedEarlyErrors(root, "test");
    const plain = parseSourceFile("script.js", "eval = 1;", "js");
    expect(check([plain], () => false)).toEqual([]);
    expect(check([plain], () => false)).toEqual([]);
    expect(check([plain], () => true).length).toBeGreaterThan(0);
    const changed = parseSourceFile("script.js", "function f() { let x; function x() {} }", "js");
    expect(check([changed], () => false).length).toBeGreaterThan(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
