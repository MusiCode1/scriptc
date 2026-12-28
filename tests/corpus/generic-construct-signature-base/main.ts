import * as records from "./fixture.js";
import * as boxes from "./box.ts";
import { Base } from "./fixture.js";

class User extends records.Base<{ name: string; age: number; rank?: number }> {}
class FileKey extends Base<{ path: string; active: boolean }> {}
const user = new User({ name: "Jill", age: 23 });
const file = new FileKey({ path: "/a", active: false });
let calls = 0;
const { name: alias, age, rank = ++calls } = user;
const { path, active = true } = file;
console.log(alias, age, rank, path, active, calls);
console.log(user.name, file.read("path"), user instanceof Base, user instanceof FileKey, file instanceof records.Base);

const Named: new <A extends { value: string }>(props: A) => { readonly value: string } = class {
  readonly value: string;
  constructor(props: { value: string }) {
    this.value = props.value;
  }
};
class Key extends Named<{ value: string }> {}
console.log(new Key({ value: "ok" }).value);

class StringBox extends boxes.Box<string> {}
class NumBox extends boxes.Box<number> {}
const one = new StringBox("a");
const two = new NumBox(7);
console.log(one.get().toUpperCase(), two.get() + 3);
console.log(boxes.Box.total, one instanceof boxes.Box, two instanceof boxes.Box, one instanceof NumBox);
