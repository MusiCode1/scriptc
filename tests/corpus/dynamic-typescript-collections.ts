// TypeScript can consume unchecked input without erasing the result of a
// separate, typed collection. Both kinds of value enter the same callback.
const visible: ReadonlySet<unknown> = new Set(["a", "b", "a"]);
const mixed: Set<unknown> = new Set([1, 2, 1]);
mixed.add("1");
console.log(visible.size, visible.has(1), mixed.size, mixed.has(1), mixed.has("1"));

function group(items: any) {
  const groups = Map.groupBy(items, (item: any, i) => {
    const { name, ...rest } = item?.data ?? {};
    console.log(i, JSON.stringify(rest));
    return visible.has(name) ? name : "other";
  });
  const byIndex = Object.groupBy(items, (_: any, i) => i % 2);
  console.log(groups.size, groups.get("a")?.length, groups.get("other")?.length);
  console.log(Object.keys(byIndex).join(","));
}
group([{ data: { name: "a", extra: 1 } }, null, { data: { name: "a" } }]);

function update(item: any) {
  let calls = 0;
  function get(): any { calls++; return item; }
  console.log(get().value++, --get().value, ++get().value, get().value--, item.value, calls);
}
update({ value: "31" });
update({ value: 12n });

function byKey(items: any) {
  const named = Map.groupBy(items, (row: any): string => row.name);
  const numbered = Map.groupBy(items, (_: any, i) => i % 2);
  console.log(named.size, named.get("b")?.length, named.get("c")?.length);
  console.log(numbered.get(0)?.length, numbered.get(1)?.length);
}
byKey([{ name: "a" }, { name: "a" }, { name: "b" }]);
function byIdentity(items: any) {
  const groups = Map.groupBy(items, (row: any) => row);
  console.log(groups.size, groups.get(NaN)?.length, groups.get(0)?.length, groups.get(items[4])?.length);
}
const item = { tag: "x" };
byIdentity([NaN, NaN, -0, 0, item, item]);

function checkPaths(paths: string[], service: any) {
  console.log(paths.every(service.accept), paths.filter(service.accept).join(","), paths.some(service.accept));
}
const service: any = {
  accept: (path: string, index: number, all: string[]) => {
    console.log("called", path, index, all.length);
    return path.startsWith("/") ? "yes" : "";
  },
};
checkPaths(["/one", "two", "/three"], service);
checkPaths([], service);
