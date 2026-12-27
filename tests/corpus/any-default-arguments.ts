let calls = 0;
const amount = (arg: any, count = ++calls) => arg.x + count;
const choose = (arg: any, closed = false): string => closed ? "" : arg.key;
const describe = (name: string, extra: { retry?: number; cause?: unknown } = {}) =>
  [name, extra.retry, extra.cause].join(" ");

console.log(amount({ x: 2 }), amount({ x: 4 }, undefined), amount({ x: 7 }, 0), calls);
console.log(choose({ key: "first" }), choose({ key: "second" }, true));
console.log(describe("empty"), describe("retry", { retry: 3, cause: "busy" }));
