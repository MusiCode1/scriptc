export class Box<T> {
  static total = 0;
  value: T;
  constructor(value: T) {
    this.value = value;
    Box.total++;
  }
  get(): T {
    return this.value;
  }
}
