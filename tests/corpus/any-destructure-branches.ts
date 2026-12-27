function read(item: any, fallback: any) {
  const { name, ...rest } = item?.data ?? {};
  let extra: any;
  ({ extra } = item?.data ?? {});
  console.log(name, extra, JSON.stringify(rest));
  try {
    const { field } = item === null ? fallback : item ? item : fallback;
    console.log(field);
  } catch (error) {
    console.log((error as Error).message);
  }
  try {
    let second: any;
    ({ field: second } = item ? item : fallback);
    console.log(second);
  } catch (error) {
    console.log((error as Error).message);
  }
}
read(null, null);
read(false, undefined);
read({ field: 1, data: { name: "ok", extra: 2 } }, null);

function* selection(row: any, other: any): Generator<any, void, any> {
  try {
    const { id } = row ?? (yield* other);
    console.log(id);
  } catch (error) {
    console.log((error as Error).message);
  }
  const { field, ...rest } = { value: 1, ...row };
  console.log(field, JSON.stringify(rest));
}
function* alternative(value: any) {
  console.log("fallback");
  return value;
}
selection(null, alternative(null)).next();
selection(undefined, alternative({ id: 1 })).next();
selection({ id: 4, field: 3, value: 2 }, alternative(null)).next();
