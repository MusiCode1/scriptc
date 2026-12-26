// An island round after the first only reads the no-island frontend to
// decide its islands, and that frontend is the same call with the same
// arguments in every round. So the first round captures the decision's
// inputs and the later rounds decide from the capture instead of loading
// and checking the whole program again, which on a large program is a
// multi-load npm-static ladder per round.
//
// This compiles one real island fixture that retries through
// prepareExecutableModule, with the internal reuse switch on and off, and
// requires the same diagnostics and the same island reloads from both — with
// the first load once instead of once per round.
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { prepareExecutableModule } from "../src/executable/prepare.js";
import { islandCheckpoint } from "../src/executable/island-checkpoint.js";
import { FrontendInputTracker, trackedReadFile } from "../src/frontend/input-tracker.js";
import { runFrontend, type FrontendFactory } from "../src/frontend/pipeline.js";
import { loadProgram } from "../src/frontend/program-node.js";

const repoRoot = join(import.meta.dirname, "../../..");
const scratch: string[] = [];
afterEach(() => {
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

function build(reuse: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-island-rounds-"));
  scratch.push(dir);
  cpSync(
    join(repoRoot, "tests/corpus/6829-node-island-declared-types/node_modules"),
    join(dir, "node_modules"),
    { recursive: true },
  );
  copyFileSync(
    join(repoRoot, "tests/fixtures/node-island/declared-types.ts"),
    join(dir, "main.ts"),
  );
  let firstLoads = 0;
  let reloads = 0;
  const factory: FrontendFactory = (entry, npmStatic, externalTypes, libraryNpmStatic, options) => {
    if (options?.islandPackages === undefined && options?.islandModules === undefined) firstLoads++;
    else reloads++;
    return runFrontend(entry, loadProgram, npmStatic, externalTypes, libraryNpmStatic, options);
  };
  const result = prepareExecutableModule(
    join(dir, "main.ts"),
    { outPath: join(dir, "main"), outDir: dir },
    null,
    process.platform,
    factory,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { reuseFirstLoad: reuse },
  );
  // Paths differ per temp dir: compare diagnostics with the directory
  // replaced everywhere it appears (loc.file, message frames, rejects).
  const diagnostics = result.ok
    ? []
    : JSON.parse(JSON.stringify(result.diagnostics).split(dir).join("<dir>"));
  return { ok: result.ok, diagnostics, firstLoads, reloads };
}

test("island rounds after the first reuse the no-island load and decide the same", () => {
  const off = build(false);
  const on = build(true);
  expect(off.firstLoads).toBeGreaterThanOrEqual(2); // the fixture runs at least two rounds
  expect(on.firstLoads).toBe(1);
  expect(on.reloads).toBe(off.reloads);
  expect(on.ok).toBe(off.ok);
  expect(on.diagnostics).toEqual(off.diagnostics);
}, 600_000);

test("a stopped build restarts at its saved retry only while the inputs match", () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-resume-"));
  scratch.push(dir);
  const src = join(dir, "project");
  cpSync(join(repoRoot, "tests/corpus/6829-node-island-declared-types"), src, { recursive: true });
  const entry = join(src, "main.ts");
  function run(stop = false) {
    const tracker = new FrontendInputTracker();
    const cache = islandCheckpoint(dir, { entry }, tracker);
    const rounds: number[] = [];
    const result = tracker.runSynchronous(() =>
      prepareExecutableModule(
        entry,
        { outPath: join(src, "main"), outDir: src },
        null,
        process.platform,
        (path, npmStatic, externalTypes, libraryNpmStatic, options) =>
          runFrontend(path, loadProgram, npmStatic, externalTypes, libraryNpmStatic, options),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        {
          checkpoint: {
            load() {
              const saved = cache.load();
              rounds.push(saved?.round ?? 1);
              return saved;
            },
            save(retry) {
              expect(cache.save(retry)).toBe(true);
              rounds.push(retry.round);
              if (stop) throw new Error("interrupted");
              return true;
            },
          },
        },
      ),
    );
    expect(result.ok).toBe(true);
    return rounds;
  }
  expect(() => run(true)).toThrow("interrupted");
  expect(run()).toEqual([2]);
  expect(
    islandCheckpoint(dir, { entry, strict: true }, new FrontendInputTracker()).load(),
  ).toBeUndefined();
  appendFileSync(entry, "\nconsole.log(123);\n");
  expect(run()).toEqual([1, 2]);
  const cacheDir = join(dir, "island-rounds-v1");
  const files = readdirSync(cacheDir);
  expect(files).toHaveLength(1);
  appendFileSync(join(cacheDir, files[0]!), "corrupt");
  expect(islandCheckpoint(dir, { entry }, new FrontendInputTracker()).load()).toBeUndefined();
}, 600_000);

test("portable retries recheck copied inputs and relocate package and module paths", () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-portable-"));
  scratch.push(dir);
  const from = join(dir, "first");
  const to = join(dir, "copy");
  cpSync(join(repoRoot, "tests/corpus/6829-node-island-declared-types"), from, { recursive: true });
  const tracker = new FrontendInputTracker();
  const entry = join(from, "main.ts");
  tracker.runSynchronous(() => expect(trackedReadFile(entry)).not.toBeNull());
  const pkg = {
    name: "schemakit",
    version: "1",
    dir: join(from, "node_modules/schemakit"),
    class: "gap",
    reason: "test",
  };
  const islands = new Map([[pkg.name, pkg]]);
  const load = () =>
    islandCheckpoint(dir, { entry: join(to, "main.ts") }, new FrontendInputTracker(), to).load();
  vi.stubEnv("SCRIPTC_ISLAND_CHECKPOINT", "portable");
  try {
    expect(
      islandCheckpoint(dir, { entry }, tracker, from).save({
        round: 2,
        islands,
        retryFences: false,
        fenceFallback: islands,
        modules: new Map([
          [entry, { file: entry, class: "gap", reason: "test", decision: "auto" }],
        ]),
      }),
    ).toBe(true);
    renameSync(from, to);
    const saved = load();
    expect(saved?.islands.get(pkg.name)?.dir).toBe(join(to, "node_modules/schemakit"));
    expect(saved?.fenceFallback?.get(pkg.name)?.dir).toBe(join(to, "node_modules/schemakit"));
    expect(saved?.modules.get(join(to, "main.ts"))?.file).toBe(join(to, "main.ts"));
    vi.stubEnv("SCRIPTC_SHAPE_OVERLAY", "1");
    expect(load()).toBeUndefined();
    vi.stubEnv("SCRIPTC_SHAPE_OVERLAY", undefined);
    appendFileSync(join(to, "main.ts"), "\nconsole.log(42);");
    expect(load()).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
