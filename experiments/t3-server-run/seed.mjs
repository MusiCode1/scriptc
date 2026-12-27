// seed.mjs <entry> <names file>: prints the SCRIPTC_ISLAND_SEED JSON for the
// packages, found from the entry's project or else in pnpm's store.
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
const [entry, list] = process.argv.slice(2);
const parents = [];
for (let d = dirname(resolve(entry)); ; d = dirname(d)) {
  parents.push(join(d, "node_modules"));
  if (d === dirname(d)) break;
}
const store = parents.map((p) => join(p, ".pnpm")).find(existsSync);
const seed = readFileSync(list, "utf8").split("\n").filter(Boolean).map((name) => {
  const direct = parents.map((p) => join(p, name)).find(existsSync);
  if (direct) return { name, dir: realpathSync(direct) };
  const found = new Set();
  for (const e of store ? readdirSync(store) : []) {
    const d = join(store, e, "node_modules", name);
    if (e !== "node_modules" && existsSync(d)) found.add(realpathSync(d));
  }
  if (found.size !== 1) throw new Error(`${name}: ${found.size} installed copies`);
  return { name, dir: [...found][0] };
});
console.log(JSON.stringify(seed, null, 1));
