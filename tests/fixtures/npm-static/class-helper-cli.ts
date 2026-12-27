import { labels, run } from "class-helper";
run();

class First {
  label = "first";
}
class Second {
  label = "second";
}
class Child extends First {
  override label = "child";
}
console.log(labels([First, Second]));
console.log(labels([Second, First, Second]));
console.log(labels([First, Child]));
