import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import {
  MessageChannel,
  receiveMessageOnPort,
  Worker,
  type MessagePort,
} from "node:worker_threads";
import type { ScrDiagnostic } from "../diagnostics/diagnostic.js";
import { earlyErrorDiagnostics7 } from "./early-errors.js";
import { isJsSourceFileName } from "./tsc-codes.js";

const MAX_WORKERS = 4;
const MAX_BATCH_FILES = 8;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const BATCH_TIMEOUT_MS = 10_000;

export interface EarlyErrorWorkerData {
  ready: Int32Array;
  port: MessagePort;
}

export interface EarlyErrorBatch {
  start: number;
  files: { bytes: Uint8Array; writeTargets: boolean; moduleCode: boolean }[];
}

export interface EarlyErrorReply {
  start: number;
  json: string;
  bytes: number;
  workMs: number;
}

export function earlyErrorBatchEnd(
  sizes: readonly number[],
  start: number,
  maxFiles: number,
): number {
  let end = start;
  let bytes = 0;
  while (end < sizes.length && end - start < maxFiles) {
    bytes += sizes[end]!;
    if (bytes > MAX_BATCH_BYTES) break;
    end++;
  }
  return end;
}

// A synchronous caller can start another scan before Node delivers the exit events.
let liveWorkers = 0;

interface WorkerSlot {
  worker: Worker;
  port: MessagePort;
  ready: Int32Array;
  start: number;
  deadline: number;
}

function startWorker(url: URL): WorkerSlot {
  const { port1, port2 } = new MessageChannel();
  const ready = new Int32Array(new SharedArrayBuffer(4));
  const data: EarlyErrorWorkerData = { ready, port: port2 };
  try {
    const worker = new Worker(url, {
      workerData: data,
      transferList: [port2],
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    liveWorkers++;
    worker.once("exit", () => liveWorkers--);
    // The calling thread is synchronous. A missing reply reaches its batch deadline.
    worker.on("error", () => {});
    return { worker, port: port1, ready, start: 0, deadline: 0 };
  } catch (error) {
    port1.close();
    port2.close();
    throw error;
  }
}

type SourceFiles = Parameters<typeof earlyErrorDiagnostics7>[0];
type IsModuleCode = Parameters<typeof earlyErrorDiagnostics7>[1];

export function scanEarlyErrorsInWorkers(
  files: SourceFiles,
  isModuleCode: IsModuleCode,
  requested: number,
  url: URL,
  timeoutMs = BATCH_TIMEOUT_MS,
): ScrDiagnostic[] {
  const sources = files.filter((sf) => isJsSourceFileName(sf.fileName));
  const count = Math.min(requested, MAX_WORKERS, sources.length);
  const serial = () => earlyErrorDiagnostics7(files, isModuleCode);
  if (!Number.isInteger(count) || count < 2 || liveWorkers !== 0) return serial();
  const sizes = sources.map((sf) => sf.file.wire.byteLength);
  if (sizes.some((size) => size > MAX_BATCH_BYTES)) return serial();
  const batchFiles = Math.min(MAX_BATCH_FILES, Math.ceil(sources.length / count));
  const timings = process.env["SCRIPTC_TIMING"] === "1";
  const stats = {
    workers: count,
    files: sources.length,
    batches: 0,
    input_bytes: 0,
    reply_bytes: 0,
    setup_ms: 0,
    copy_ms: 0,
    post_ms: 0,
    wait_ms: 0,
    receive_ms: 0,
    worker_ms: 0,
  };
  const started = performance.now();
  const slots: WorkerSlot[] = [];
  let next = 0;
  const send = (slot: WorkerSlot) => {
    const start = next;
    const end = earlyErrorBatchEnd(sizes, start, batchFiles);
    const copyStart = timings ? performance.now() : 0;
    const batch: EarlyErrorBatch = { start, files: [] };
    for (; next < end; next++) {
      const sf = sources[next]!;
      // A remote walk cannot report individual trivia reads to the input tracker.
      sf.file.noteSourceText();
      const bytes = sf.file.wire.copyBytes();
      stats.input_bytes += bytes.length;
      batch.files.push({ bytes, writeTargets: sf.file.writeTargets, moduleCode: isModuleCode(sf) });
    }
    const postStart = timings ? performance.now() : 0;
    Atomics.store(slot.ready, 0, 0);
    slot.start = start;
    slot.deadline = performance.now() + timeoutMs;
    slot.port.postMessage(
      batch,
      batch.files.map((file) => file.bytes.buffer as ArrayBuffer),
    );
    stats.batches++;
    if (timings) {
      stats.copy_ms += postStart - copyStart;
      stats.post_ms += performance.now() - postStart;
    }
  };

  try {
    for (let i = 0; i < count; i++) slots.push(startWorker(url));
    if (timings) stats.setup_ms = performance.now() - started;
    const diagnostics: ScrDiagnostic[] = [];
    let pending = 0;
    for (const slot of slots) {
      if (next === sources.length) break;
      send(slot);
      pending++;
    }
    // Slots are reused in dispatch order. Each holds at most one batch, so a
    // later reply waits in its own port without accumulating an unbounded queue.
    for (let head = 0; pending > 0; head = (head + 1) % slots.length) {
      const slot = slots[head]!;
      const waitStart = performance.now();
      // The preceding batch can publish its state before it sends its wakeup.
      // A late wakeup must leave this batch waiting for its own reply.
      while (Atomics.load(slot.ready, 0) === 0) {
        const remaining = slot.deadline - performance.now();
        if (remaining <= 0 || Atomics.wait(slot.ready, 0, 0, remaining) === "timed-out") break;
      }
      const state = Atomics.load(slot.ready, 0);
      if (state !== 1)
        throw new Error(state === 0 ? "early error worker timeout" : "early error worker failed");
      const received = timings ? performance.now() : 0;
      const reply = receiveMessageOnPort(slot.port)?.message as EarlyErrorReply | undefined;
      if (reply?.start !== slot.start || typeof reply.json !== "string")
        throw new Error("missing early error reply");
      const batchDiagnostics: unknown = JSON.parse(reply.json);
      if (!Array.isArray(batchDiagnostics)) throw new Error("invalid early error reply");
      for (const diagnostic of batchDiagnostics as ScrDiagnostic[]) diagnostics.push(diagnostic);
      if (timings) {
        stats.reply_bytes += reply.bytes;
        stats.worker_ms += reply.workMs;
        stats.wait_ms += received - waitStart;
        stats.receive_ms += performance.now() - received;
      }
      if (next < sources.length) send(slot);
      else pending--;
    }
    if (timings) process.stderr.write(`scriptc early-errors ${JSON.stringify(stats)}\n`);
    return diagnostics;
  } catch (error) {
    if (timings) process.stderr.write(`scriptc early-errors fallback: ${String(error)}\n`);
  } finally {
    for (const slot of slots) {
      slot.port.close();
      void slot.worker.terminate();
    }
  }
  return serial();
}

export const parallelEarlyErrors: typeof earlyErrorDiagnostics7 = (files, isModuleCode) => {
  const requested = Number(process.env["SCRIPTC_FRONTEND_WORKERS"]);
  const count = Math.min(requested, availableParallelism());
  const url = new URL("./early-errors-worker.js", import.meta.url);
  if (Number.isInteger(requested) && count >= 2 && existsSync(url))
    return scanEarlyErrorsInWorkers(files, isModuleCode, count, url);
  return earlyErrorDiagnostics7(files, isModuleCode);
};

// Only cache clean syntax checks. The remaining files keep their source order,
// and every file still contributes its text to the outer build's dependencies.
export function cachedEarlyErrors(root: string, compiler: string): typeof earlyErrorDiagnostics7 {
  const dir = join(root, "early-errors-v1", compiler);
  return (files, isModuleCode) => {
    const started = performance.now();
    const pending: (typeof files)[number][] = [];
    const keys: string[] = [];
    let hits = 0,
      writes = 0;
    for (const sf of files) {
      if (!isJsSourceFileName(sf.fileName)) continue;
      sf.file.noteSourceText();
      const key = createHash("sha256")
        .update(JSON.stringify([sf.fileName, sf.file.writeTargets, isModuleCode(sf)]))
        .update(sf.text, "utf16le")
        .digest("hex");
      try {
        if (readFileSync(join(dir, key), "utf8") === key) {
          hits++;
          continue;
        }
      } catch {
        /* Miss. */
      }
      pending.push(sf);
      keys.push(key);
    }
    const scanned = performance.now();
    const diagnostics = pending.length ? parallelEarlyErrors(pending, isModuleCode) : [];
    const finished = performance.now();
    if (!diagnostics.length && keys.length) {
      let tmp: string | undefined;
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        for (const key of keys) {
          tmp = join(dir, randomUUID());
          writeFileSync(tmp, key, { mode: 0o600, flag: "wx" });
          renameSync(tmp, join(dir, key));
          tmp = undefined;
          writes++;
        }
      } catch {
        if (tmp)
          try {
            unlinkSync(tmp);
          } catch {
            /* Best effort. */
          }
      }
    }
    if (process.env["SCRIPTC_TIMING"] === "1")
      process.stderr.write(
        "scriptc early-cache " +
          JSON.stringify({
            hits,
            misses: pending.length,
            writes,
            readMs: scanned - started,
            scanMs: finished - scanned,
            writeMs: performance.now() - finished,
          }) +
          "\n",
      );
    return diagnostics;
  };
}
