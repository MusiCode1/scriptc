export declare const Base: new <A extends object>(args: A) => Readonly<A> & {
  read(k: string): unknown;
};
