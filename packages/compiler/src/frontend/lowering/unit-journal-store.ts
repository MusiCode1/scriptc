/* Disk publication for SCRIPTC_INCR_DURABLE=1. A batch's small index is its
 * commit point. Only complete, checksummed indexes are visible to readers.
 * The index names the batch and the frontend dependencies by content digest. */
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  frontendInputsStillMatch,
  invalidateTrackedPath,
  recordFrontendDependencies,
  validFrontendInputSnapshot,
  type FrontendInputSnapshot,
} from "../input-tracker.js";

export const UNITS_PER_BATCH = 64;
const DIGEST = /^[0-9a-f]{64}$/;

export interface BatchIndex {
  readonly snapshot: string;
  readonly inputs: string;
  readonly units: readonly string[];
  readonly payload: string;
}

function checksum(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function readChecked(directory: string, name: string, suffix: string): Buffer | null {
  try {
    const bytes = readFileSync(join(directory, name + suffix));
    return checksum(bytes) === name ? bytes : null;
  } catch {
    return null;
  }
}

function writeAtomic(path: string, bytes: Uint8Array): void {
  const stage = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(stage, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(stage, path);
    invalidateTrackedPath(path);
  } catch (error) {
    try {
      unlinkSync(stage);
    } catch {
      // The stage may already be gone.
    }
    throw error;
  }
}

function decodeIndex(bytes: Buffer, snapshot: string): BatchIndex | null {
  try {
    const index = JSON.parse(bytes.toString("utf8")) as BatchIndex;
    if (
      index?.snapshot !== snapshot ||
      typeof index.inputs !== "string" ||
      !DIGEST.test(index.inputs) ||
      typeof index.payload !== "string" ||
      !DIGEST.test(index.payload) ||
      !Array.isArray(index.units) ||
      index.units.length === 0 ||
      index.units.length > UNITS_PER_BATCH ||
      !index.units.every((name) => typeof name === "string") ||
      new Set(index.units).size !== index.units.length
    )
      return null;
    return index;
  } catch {
    return null;
  }
}

export class UnitJournalStore {
  private readonly directory: string;
  private readonly indexes = new Map<string, BatchIndex[]>();
  private readonly inputMatches = new Map<string, boolean>();
  private readonly writtenInputs = new Set<string>();
  private lastDependencies: FrontendInputSnapshot | null = null;
  private lastInputs = "";

  constructor(
    directory: string,
    private readonly snapshot: string,
  ) {
    this.directory = join(directory, snapshot);
    let names: string[];
    try {
      names = readdirSync(this.directory).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".index")) continue;
      const digest = name.slice(0, -6);
      if (!DIGEST.test(digest)) continue;
      const bytes = readChecked(this.directory, digest, ".index");
      if (bytes === null) continue;
      const index = decodeIndex(bytes, snapshot);
      if (index === null) continue;
      for (const unit of index.units) {
        const entries = this.indexes.get(unit);
        if (entries) entries.push(index);
        else this.indexes.set(unit, [index]);
      }
    }
  }

  index(unit: string): BatchIndex | undefined {
    return this.indexes.get(unit)?.at(-1);
  }

  /** Different rule revisions can publish the same unit into this snapshot. */
  candidates(unit: string): readonly BatchIndex[] {
    return this.indexes.get(unit) ?? [];
  }

  read(index: BatchIndex): Buffer | null {
    let matches = this.inputMatches.get(index.inputs);
    if (matches === undefined) {
      matches = this.inputsMatch(index.inputs);
      this.inputMatches.set(index.inputs, matches);
    }
    return matches ? readChecked(this.directory, index.payload, ".units") : null;
  }

  private inputsMatch(digest: string): boolean {
    const bytes = readChecked(this.directory, digest, ".inputs");
    if (bytes === null) return false;
    try {
      const snapshot: unknown = JSON.parse(bytes.toString("utf8"));
      if (!validFrontendInputSnapshot(snapshot) || !frontendInputsStillMatch(snapshot))
        return false;
      recordFrontendDependencies(snapshot);
      return true;
    } catch {
      return false;
    }
  }

  private publishInputs(dependencies: FrontendInputSnapshot): string {
    if (this.lastDependencies === dependencies) return this.lastInputs;
    const bytes = Buffer.from(JSON.stringify(dependencies));
    const digest = checksum(bytes);
    if (!this.writtenInputs.has(digest)) {
      writeAtomic(join(this.directory, `${digest}.inputs`), bytes);
      this.writtenInputs.add(digest);
    }
    this.lastDependencies = dependencies;
    this.lastInputs = digest;
    return digest;
  }

  publish(
    units: readonly string[],
    bytes: Uint8Array,
    dependencies: FrontendInputSnapshot,
  ): boolean {
    if (!dependencies.stable) return false;
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      const inputs = this.publishInputs(dependencies);
      const payload = checksum(bytes);
      writeAtomic(join(this.directory, `${payload}.units`), bytes);
      const index: BatchIndex = { snapshot: this.snapshot, inputs, units, payload };
      const indexBytes = Buffer.from(JSON.stringify(index));
      writeAtomic(join(this.directory, `${checksum(indexBytes)}.index`), indexBytes);
      return true;
    } catch {
      // A failed cache write only costs a subsequent build its reuse.
      return false;
    }
  }
}
