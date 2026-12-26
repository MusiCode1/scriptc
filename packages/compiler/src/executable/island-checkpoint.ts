import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  frontendInputsStillMatch,
  validFrontendInputSnapshot,
  type FrontendInputTracker,
} from "../frontend/input-tracker.js";
import type { IslandRetry, PrepareRoundOptions } from "./prepare.js";

function digest(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

// Only the Node driver creates checkpoints, under its private build cache.
// The frontend must observe the skipped rounds' inputs on every subsequent
// build, including when a later retry replaces this checkpoint.
export function islandCheckpoint(
  root: string,
  build: object,
  tracker: FrontendInputTracker,
): NonNullable<PrepareRoundOptions["checkpoint"]> {
  const key = digest(JSON.stringify([process.cwd(), process.arch, build]));
  const dir = join(root, "island-rounds-v1");
  const path = join(dir, key + ".json");
  return {
    load() {
      try {
        const data = readFileSync(path, "utf8");
        const body = data.slice(65);
        if (digest(body) !== data.slice(0, 64)) return;
        const saved = JSON.parse(body);
        if (
          saved.key !== key ||
          !validFrontendInputSnapshot(saved.inputs) ||
          !frontendInputsStillMatch(saved.inputs)
        )
          return;
        const retry: IslandRetry = {
          round: saved.round,
          islands: new Map(saved.islands),
          modules: new Map(saved.modules),
          retryFences: saved.retryFences,
          fenceFallback: saved.fenceFallback === null ? null : new Map(saved.fenceFallback),
        };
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
