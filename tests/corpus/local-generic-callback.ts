function make(prefix: string) {
  let calls = 0;
  const visit = <T>(item: T) => {
    console.log(prefix, ++calls);
    return item;
  };
  return { visit };
}
const one = make("one");
const two = make("two");
const again = one.visit;
console.log(one.visit === again, one.visit === two.visit);
console.log(again("hello"), two.visit(7), one.visit(true));

function run(label: string) {
  const format = <T>(value: T) => label + ":" + String(value);
  return [1, 2].map(format).join(",");
}
console.log(run("a"), run("b"));

// Direct calls through a chain of local generics must forward the original
// counter and prefix once, even when the caller uses the prefix as well.
function chain(prefix: string) {
  let count = 0;
  const read = <T>(value: T) => prefix + String(value) + ++count;
  const wrap = <T>(value: T) => prefix + read(value);
  const outer = <T>(value: T) => wrap(value);
  return { one: () => outer(1), two: () => outer("s") };
}
const left = chain("A");
const right = chain("B");
console.log(left.one(), right.two(), left.two());
