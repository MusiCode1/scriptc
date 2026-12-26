import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  frontendInputsStillMatch,
  validFrontendInputSnapshot,
  type FrontendInputTracker,
} from "../frontend/input-tracker.js";
import { frontendEnvironment } from "../frontend/environment.js";
import type { IslandRetry, PrepareRoundOptions } from "./prepare.js";

function digest(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

// Only the Node driver creates checkpoints, under its private build cache.
// The frontend must observe the skipped rounds' inputs on every subsequent
// build, including when a later retry replaces this checkpoint.
export function islandCheckpoint(
  root: string,
  build: { entry: string; [option: string]: unknown },
  tracker: FrontendInputTracker,
  workspace = process.cwd(),
): NonNullable<PrepareRoundOptions["checkpoint"]> {
  // Sibling workspaces have the same ancestor lookup chain. Keep other
  // projects separate unless their private cache is explicitly shared.
  const portable =
    process.env["SCRIPTC_ISLAND_CHECKPOINT"] === "portable" &&
    build.entry.startsWith(workspace + sep);
  const scope = portable ? dirname(workspace) : workspace;
  const entry = portable ? relative(workspace, build.entry) : build.entry;
  const key = digest(
    JSON.stringify([scope, process.arch, frontendEnvironment(), { ...build, entry }]),
  );
  const dir = join(root, "island-rounds-v1");
  const path = join(dir, key + ".json");
  return {
    load() {
      try {
        const data = readFileSync(path, "utf8");
        const body = data.slice(65);
        if (digest(body) !== data.slice(0, 64)) return;
        const saved = JSON.parse(body);
        if (saved.key !== key || !validFrontendInputSnapshot(saved.inputs)) return;
        const retry: IslandRetry = {
          round: saved.round,
          islands: new Map(saved.islands),
          modules: new Map(saved.modules),
          retryFences: saved.retryFences,
          fenceFallback: saved.fenceFallback === null ? null : new Map(saved.fenceFallback),
        };
        if (saved.workspace !== workspace) {
          if (!portable || dirname(saved.workspace) !== scope) return;
          const from: string = saved.workspace;
          const move = (path: string) =>
            path === from || path.startsWith(from + sep)
              ? workspace + path.slice(from.length)
              : path;
          for (const probe of saved.inputs.probes) {
            if (probe.op === "host") continue;
            probe.path = move(probe.path);
            if (probe.op === "realpath" && probe.target !== null) probe.target = move(probe.target);
            // Metadata alone cannot validate a copy on another filesystem.
            if (probe.op === "file") delete probe.identity;
          }
          for (const set of [retry.islands, retry.fenceFallback]) {
            if (set) for (const pkg of set.values()) pkg.dir = move(pkg.dir);
          }
          retry.modules = new Map(
            [...retry.modules].map(([file, mod]) => [move(file), { ...mod, file: move(mod.file) }]),
          );
        }
        if (!frontendInputsStillMatch(saved.inputs)) return;
        for (const probe of saved.inputs.probes) tracker.record(probe);
        return retry;
      } catch {
        return;
      }
    },
    save(retry) {
      const tmp = path + "." + randomUUID();
      try {
        const inputs = tracker.snapshot();
        if (!inputs.stable || inputs.probes.length === 0) return false;
        const body = JSON.stringify({
          key,
          workspace,
          inputs,
          round: retry.round,
          retryFences: retry.retryFences,
          islands: [...retry.islands],
          modules: [...retry.modules],
          fenceFallback: retry.fenceFallback === null ? null : [...retry.fenceFallback],
        });
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(tmp, digest(body) + "\n" + body, { flag: "wx", mode: 0o600 });
        renameSync(tmp, path);
        return true;
      } catch {
        try {
          rmSync(tmp, { force: true });
        } catch {
          /* Optional cache. */
        }
        return false;
      }
    },
  };
}
