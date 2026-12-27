import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { observeFrontendInputs, trackedReadFile } from "../input-tracker.js";
import type { Node, Program } from "../ts7/adapter.js";
import { UnitJournalStore } from "./unit-journal-store.js";
import { directoryUnitStore, UnitReuse, type UnitReuseHooks } from "./unit-reuse.js";

test("a batch reader verifies dependencies and checksums when its payload is requested", () => {
  const root = mkdtempSync(join(tmpdir(), "scriptc-journal-batch-"));
  try {
    const file = join(root, "package.json");
    writeFileSync(file, '{"type":"module"}');
    const { inputs } = observeFrontendInputs(() => trackedReadFile(file));
    const writer = new UnitJournalStore(root, "snapshot");
    const payload = Buffer.from("record contents");
    expect(writer.publish(["a", "b"], payload, inputs)).toBe(true);
    const directory = join(root, "snapshot");
    const reader = new UnitJournalStore(root, "snapshot");
    const index = reader.index("a")!;
    expect(index).toBeDefined();
    expect(reader.index("b")).toBe(index);
    expect(new UnitJournalStore(root, "different").index("a")).toBeUndefined();
    expect(reader.read(index)).toEqual(payload);

    const journalFiles = readdirSync(directory);
    const batch = join(
      directory,
      journalFiles.find((name) => name.endsWith(".units"))!,
    );
    writeFileSync(batch, "record contentX");
    expect(reader.read(index)).toBeNull();
    writeFileSync(batch, payload);

    writeFileSync(file, '{"type":"commonjs"}');
    const readerAfterEdit = new UnitJournalStore(root, "snapshot");
    expect(readerAfterEdit.read(readerAfterEdit.index("a")!)).toBeNull();
    const manifest = join(
      directory,
      journalFiles.find((name) => name.endsWith(".index"))!,
    );
    writeFileSync(manifest, "{");
    writeFileSync(`${manifest}.dead-writer.tmp`, "{");
    expect(new UnitJournalStore(root, "snapshot").index("a")).toBeUndefined();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("the actual pass's stream representation and compiler namespace scope reuse", () => {
  const root = mkdtempSync(join(tmpdir(), "scriptc-journal-pass-"));
  try {
    const program = {
      getSourceFiles: () => [],
      getCompilerOptions: () => ({}),
    } as unknown as Program;
    const hooks: UnitReuseHooks = { facts: () => "", exportsOf: () => null, isLocal: () => false };
    const pass = {
      generalNodeStreams: false,
      dynNodeStreams: false,
      readOnly: false,
      roots: null,
    };
    const open = (compiler: string, mode = pass, rule = "a") =>
      UnitReuse.open(
        {
          ...directoryUnitStore(root, compiler, { "Object.assign": rule }),
          journalDirectory: join(root, compiler),
        },
        program,
        [],
        hooks,
        mode,
      );
    const source = {} as Node;
    observeFrontendInputs(() => {
      const reuse = open("compiler-v1");
      const record = { name: "unit", fn: null, poisoned: false, events: [], tables: {}, reads: {} };
      reuse.note("unit", "source.ts", record, false, null);
      reuse.note(
        "merge",
        "source.ts",
        { ...record, name: "merge", rules: ["Object.assign"] },
        false,
        null,
      );
      reuse.flush();
    });
    expect(open("compiler-v1").candidate("unit", "source.ts", source, [])?.record.name).toBe(
      "unit",
    );
    const revised = open("compiler-v1", pass, "b");
    expect(revised.candidate("unit", "source.ts", source, [])?.record.name).toBe("unit");
    expect(revised.candidate("merge", "source.ts", source, [])).toBeNull();
    observeFrontendInputs(() => {
      revised.note(
        "merge",
        "source.ts",
        {
          name: "merge",
          fn: null,
          poisoned: false,
          events: [],
          tables: {},
          reads: {},
          rules: ["Object.assign"],
        },
        false,
        null,
      );
      revised.flush();
    });
    for (const version of ["a", "b"]) {
      expect(
        open("compiler-v1", pass, version).candidate("merge", "source.ts", source, [])?.record.name,
      ).toBe("merge");
    }
    for (const dynNodeStreams of [false, true]) {
      const reuse = open("compiler-v1", { ...pass, generalNodeStreams: true, dynNodeStreams });
      expect(reuse.candidate("unit", "source.ts", source, [])).toBeNull();
    }
    expect(open("compiler-v2").candidate("unit", "source.ts", source, [])).toBeNull();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
