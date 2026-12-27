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
