// The receiver crosses a checked-dynamic boundary. Copies preserve object
// identity, stable order for equal keys, and the original list.
function copies(rows: any) {
  const ranked = rows.toSorted((a: any, b: any) => a.rank - b.rank);
  const reversed = rows.toReversed();
  console.log(ranked.map((r: any) => r.id).join(), reversed.map((r: any) => r.id).join());
  console.log(ranked !== rows, reversed !== rows, ranked[2] === rows[0], rows[0].id);
}
copies([{ id: "c", rank: 2 }, { id: "a", rank: 1 }, { id: "b", rank: 1 }]);

function order(items: any) {
  console.log(items.toSorted().join(), items.toReversed().join(), items.join());
}
order([20, 3, 10]);
