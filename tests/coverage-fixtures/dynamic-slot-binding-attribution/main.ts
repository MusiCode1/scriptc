import { hook as imported, type Hook } from "./bindings.js";

let hook: Hook = () => 2;
let cold: Hook = () => 3;

function run(rounds: number): number {
  let total = 0;
  for (let i = 0; i < rounds; i++) {
    if (typeof hook === "function") total += hook();
    if (typeof imported === "function") total += imported() + imported();
  }
  return total;
}

console.log(run(10), typeof cold);
