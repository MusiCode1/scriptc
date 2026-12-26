import { existsSync } from "node:fs";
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

export interface EarlyErrorJob {
  files: { index: number; bytes: Uint8Array; writeTargets: boolean; moduleCode: boolean }[];
  ready: Int32Array;
  port: MessagePort;
}

export type EarlyErrorReply = { index: number; diagnostics: ScrDiagnostic[] }[];

export const parallelEarlyErrors: typeof earlyErrorDiagnostics7 = (files, isModuleCode) => {
  const serial = () => earlyErrorDiagnostics7(files, isModuleCode);
  const sources = files.filter((sf) => isJsSourceFileName(sf.fileName));
  const count = Math.min(
    Number(process.env["SCRIPTC_FRONTEND_WORKERS"]),
    availableParallelism(),
    8,
    sources.length,
  );
  const url = new URL("./early-errors-worker.js", import.meta.url);
  if (!Number.isInteger(count) || count < 2 || !existsSync(url)) return serial();

  const workers: Worker[] = [];
  const ports: MessagePort[] = [];
  try {
    const jobs: EarlyErrorJob[] = [];
    for (let i = 0; i < count; i++) {
      const { port1, port2 } = new MessageChannel();
      ports.push(port1);
      const job: EarlyErrorJob = {
        files: [],
        ready: new Int32Array(new SharedArrayBuffer(4)),
        port: port2,
      };
      jobs.push(job);
      for (let index = i; index < sources.length; index += count) {
        const sf = sources[index]!;
        // A remote walk cannot report individual trivia reads to the input tracker.
        sf.file.noteSourceText();
        job.files.push({
          index,
          bytes: sf.file.wire.copyBytes(),
          writeTargets: sf.file.writeTargets,
          moduleCode: isModuleCode(sf),
        });
      }
      const worker = new Worker(url, {
        workerData: job,
        transferList: [port2, ...job.files.map((f) => f.bytes.buffer as ArrayBuffer)],
      });
      workers.push(worker);
      // The synchronous reader handles a missing reply by rerunning the whole pass.
      worker.on("error", () => {});
    }
    const ordered: ScrDiagnostic[][] = [];
    for (const [i, job] of jobs.entries()) {
      if (Atomics.wait(job.ready, 0, 0, 30000) === "timed-out")
        throw new Error("early error worker timeout");
      const reply = receiveMessageOnPort(ports[i]!)?.message as EarlyErrorReply | undefined;
      if (!reply || reply.length !== job.files.length) throw new Error("missing early error reply");
      for (const { index, diagnostics } of reply) ordered[index] = diagnostics;
    }
    if (process.env["SCRIPTC_TIMING"] === "1")
      process.stderr.write(`scriptc early-errors workers=${count} files=${sources.length}\n`);
    return ordered.flat();
  } catch (error) {
    if (process.env["SCRIPTC_TIMING"] === "1")
      process.stderr.write(`scriptc early-errors fallback: ${String(error)}\n`);
  } finally {
    for (const port of ports) port.close();
    for (const worker of workers) void worker.terminate();
  }
  return serial();
};
