import * as fs from "node:fs";
import { open, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const file = join(tmpdir(), `scr-numeric-open-${process.pid}.txt`);
let calls = 0;
function flags(): number {
  calls++;
  return fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
}
function fail(): number { throw new Error("unexpected default"); }

async function main() {
  const write = await open(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    await write.writeFile("hello");
  } finally { await write.close(); }

  const read = await fs.promises.open(file, flags());
  try {
    const {size: bytes = fail(), mode, mtimeMs} = await read.stat();
    console.log(bytes, mode > 0, mtimeMs > 0, calls);
    console.log(await read.readFile("utf8"));
  } finally { await read.close(); }

  const {size, mtime} = await stat(file);
  const {size: big, mtimeNs} = fs.statSync(file, {bigint: true});
  console.log(big === BigInt(size), mtimeNs > 0n, mtime.getTime() > 0);
  fs.unlinkSync(file);
  const pending = open(file, fs.constants.O_RDONLY);
  console.log("started");
  try { await pending; } catch (error) {
    console.log((error as NodeJS.ErrnoException).code);
  }
  try { await open(file, 1.5); } catch (error) {
    console.log((error as NodeJS.ErrnoException).code);
  }
}
main();
