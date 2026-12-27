import { PassThrough, Readable, Writable, pipeline } from "node:stream";
import { Effect } from "effect";

const sink = new Writable({
  write(chunk, _encoding, callback) {
    console.log("chunk", String(chunk));
    callback();
  },
});
function drain(source: Readable, target: NodeJS.WritableStream): void {
  source.pipe(target);
}
const loose: any = new PassThrough();
const through: PassThrough = loose;
through.end();
void pipeline;
drain(Readable.from(["a", "b"]), sink);
console.log(Effect.runSync(Effect.succeed(42)));
