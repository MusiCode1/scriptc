import type { IrLibFn } from "../builtin-signatures.js";

export const fspNeverThrow: readonly IrLibFn[] = [
  // The settled promise takes the pending open error as its rejection.
  "fsp.openNumeric",
];
