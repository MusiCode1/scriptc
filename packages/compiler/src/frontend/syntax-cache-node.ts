import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AstFile } from "./ts7/ast-node.js";
import type { SyntaxCache } from "./ts7/source-parser.js";

const limit = 16 * 1024 * 1024;
const counters = () => ({
  hits: 0,
  preexistingEntries: 0,
  misses: 0,
  writes: 0,
  errors: 0,
  readBytes: 0,
  writtenBytes: 0,
  readMs: 0,
  writeMs: 0,
  parseMs: 0,
});
// Only detached syntax trees from the noResolve parser belong here.
export function createSyntaxCache(executable: () => string): SyntaxCache | undefined {
  const root = process.env["SCRIPTC_CACHE_DIR"] ?? "";
  if (!root || process.env["SCRIPTC_SYNTAX_CACHE"] !== "1") return undefined;
  const stats = { workspace: counters(), dependencies: counters() };
  // Count each key found on disk once, excluding entries this parser wrote.
  const seen = new Set<string>();
  const layer = (path: string) => (path.includes("/node_modules/") ? "dependencies" : "workspace");
  let checker: string | undefined;
  function entry(path: string, source: string) {
    // Identical parser binaries in separate installs produce the same detached
    // syntax tree. The source path still belongs to the tree itself.
    checker ??= createHash("sha256").update(readFileSync(executable())).digest("hex");
    const key = createHash("sha256")
      .update(JSON.stringify([checker, path]))
      .update(source, "utf16le")
      .digest("hex");
    const dir = join(root, "syntax-v2", layer(path), key.slice(0, 2));
    return { dir, key, file: join(dir, key) };
  }
  const digest = (key: string, data: Uint8Array) =>
    createHash("sha256").update(key).update(data).digest();
  return {
    read(path, source) {
      const c = stats[layer(path)],
        start = performance.now();
      c.misses++;
      try {
        const { file, key } = entry(path, source);
        const st = statSync(file, { throwIfNoEntry: false });
        if (!st || st.size > limit || st.size < 37) return undefined;
        const bytes = readFileSync(file);
        c.readBytes += bytes.length;
        const data = bytes.subarray(32);
        if (!digest(key, data).equals(bytes.subarray(0, 32)) || data.readUInt32LE(0) > 1) {
          c.errors++;
          return undefined;
        }
        const tree = new AstFile(data.subarray(4), undefined, { writeTargets: data[0] === 1 })
          .sourceFile;
        if (tree.fileName !== path || tree.text !== source) {
          c.errors++;
          return undefined;
        }
        c.hits++;
        if (!seen.has(key)) {
          seen.add(key);
          c.preexistingEntries++;
        }
        c.misses--;
        return tree;
      } catch {
        c.errors++;
        return undefined;
      } finally {
        c.readMs += performance.now() - start;
      }
    },
    write(path, source, tree, parseMs) {
      const c = stats[layer(path)],
        start = performance.now();
      c.parseMs += parseMs;
      let tmp: string | undefined;
      try {
        if (tree.file.wire.byteLength + 36 > limit) return;
        const { dir, key, file } = entry(path, source);
        const data = Buffer.concat([
          Buffer.from([Number(tree.file.writeTargets), 0, 0, 0]),
          tree.file.wire.copyBytes(),
        ]);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        tmp = file + "." + randomUUID();
        writeFileSync(tmp, Buffer.concat([digest(key, data), data]), { flag: "wx", mode: 0o600 });
        renameSync(tmp, file);
        seen.add(key);
        c.writes++;
        c.writtenBytes += data.length + 32;
      } catch {
        c.errors++;
        if (tmp)
          try {
            unlinkSync(tmp);
          } catch {
            /* Best effort. */
          }
      } finally {
        c.writeMs += performance.now() - start;
      }
    },
    close() {
      if (process.env["SCRIPTC_TIMING"] === "1")
        process.stderr.write(
          "scriptc syntax-cache " +
            JSON.stringify({ ...stats, peakRssKiB: process.resourceUsage().maxRSS }) +
            "\n",
        );
    },
  };
}
