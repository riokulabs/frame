// What a process with the tests of an author tells the one that started it.

/** Each on a line of its own, as JSON. A test has the names of those around it before its own, with " > " between them. */
export type Told =
  | { readonly begins: string }
  | { readonly ends: string }
  | { readonly test: string; readonly state: "passed" | "failed" | "skipped" | "todo"; readonly error?: string }
  | { readonly call: number; readonly is: "begun" | "over"; readonly in?: string }
  /** The process ends. `in`: the test that ended it. */
  | { readonly exit: true; readonly in?: string }
  /** Every test is over, and each was told. */
  | { readonly over: true };
