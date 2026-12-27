export type Hook = (() => number) | AbortSignal | Map<string, (x: number) => string>;

export let hook: Hook = () => 1;
