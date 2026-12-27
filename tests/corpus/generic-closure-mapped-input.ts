type Message = { id: string; text: string };
type Count = { id: string; count: number };

// With T unresolved, Omit<T, "id"> has no properties the compiler can inspect.
// The closure still has to accept and forward the properties each caller supplies.
const withId = (id: string) =>
  <T>(value: Omit<T, "id">): T =>
    ({ ...value, id }) as T;

const first = withId("first");
const second = withId("second");
const message = first<Message>({ text: "ready" });
const count = second<Count>({ count: 3 });
const otherCount = first<Count>({ count: 7 });

console.log(message.id, message.text);
console.log(count.id, count.count);
console.log(otherCount.id, otherCount.count);
