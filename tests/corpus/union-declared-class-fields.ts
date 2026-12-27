class Started extends Error {
  declare readonly kind: "start";
  constructor() {
    super("s");
    Object.assign(this, { kind: "start" });
  }
}
class Stopped extends Error {
  declare readonly kind: "stop";
  declare readonly reason: string;
  constructor() {
    super("e");
    Object.assign(this, { kind: "stop", reason: "end" });
  }
}
let calls = 0;
function get(which: boolean): Started | Stopped {
  calls++;
  return which ? new Stopped() : new Started();
}
function report(event: Started | Stopped) {
  console.log(event.kind);
  if (event.kind === "stop") console.log(event.reason);
}
report(get(true));
report(get(false));
console.log(get(true).kind, calls);
