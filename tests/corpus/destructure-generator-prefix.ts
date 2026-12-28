function* items(n: number) {
  try {
    for (let i = 0; i < n; i++) {
      console.log("yield", i);
      yield { id: i };
    }
    return { id: 99 };
  } finally {
    console.log("close");
  }
}

function show(n: number) {
  const gen = items(n);
  const [first, , third] = gen;
  console.log(first?.id, third?.id, gen.next().done);
}

show(0);
show(1);
show(2);
show(4);

function* badClose() {
  try {
    yield 1;
  } finally {
    throw new Error("failed close");
  }
}

try {
  const [value] = badClose();
  console.log("unexpected", value);
} catch {
  console.log("caught");
}
