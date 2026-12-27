// Each call captures its own label. The returned function accepts both an
// argument typed by the caller and one passed through an any parameter.
const wrap = (label: string) => <T>(value: T, print: any) => {
  print(label, value);
  return value;
};
const log = (label: string, value: any) => console.log(label, value);
const left = wrap("left");
const right = wrap("right");
const again = left;
console.log(left !== right, left === again);
console.log(left(4, log) + 1, right("hello", log).toUpperCase());
const item = { id: 21 };
console.log(again(item, log) === item);

const read = (key: string) =>
  function <T>(source: any, fallback: T): T {
    return source[key] ?? fallback;
  };
const get = read("id");
console.log(get(item, 0), get({}, "missing"));
