function skip(s: ArrayLike<string>) {
  let i = 0;
  while (i < s.length && /x/.test(s[i]!)) i++;
  console.log(s[i], i, s.length);
}
skip("xxa");
skip(["x", "b"]);
skip({ 0: "c", length: 1 });
skip("");

function sum(xs: ArrayLike<number>) {
  let total = 0;
  for (let j = 0; j < xs.length; j++) total += xs[j]!;
  return total;
}
console.log(sum(new Uint8Array([5, 4])), sum([1, 2]), sum({ 0: 1, 1: 2, length: 2 }));

function mapped(input: any) {
  const values = Array.from(input, (value: any, i) => String(value) + i);
  console.log(values.join(","));
}
mapped("a🙂z");
mapped(new Map([["a", 1], ["b", 2]]).keys());
mapped({ 0: "b", 1: "d", length: 2 });
function live(input: any) {
  const result = Array.from(input, (n: any, i) => {
    if (i === 0) input.push(5);
    return n + 1;
  });
  console.log(result.join(","));
}
live([1, 2]);
function upper(words: string | null) {
  if (words) console.log(Array.from(words, (char) => char.toUpperCase()).join("|"));
}
upper("a🙂z");
