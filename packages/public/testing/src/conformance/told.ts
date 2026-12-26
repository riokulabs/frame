// What a process with the tests of an author tells the one that started it.

import { writeSync } from "node:fs";
import type { Written } from "./record.ts";

/**
 * Each on a line of its own, as JSON. The full name of a test has the names of those around it before its own, with " > "
 * between them. As several can have the same one, `begins` and `ends` have a number before it, such as "2:shop > saves".
 */
export type Told =
  | { readonly begins: string }
  | { readonly ends: string }
  /** `test` is empty for what went wrong in the file, after its tests. */
  | { readonly test: string; readonly state: "passed" | "failed" | "skipped" | "todo"; readonly error?: string }
  | { readonly call: number; readonly is: "begun" | "over"; readonly in?: string }
  /** What a test sent, what came and what is stored. `written` is as in `begins`. */
  | ({ readonly written: string } & Written)
  /** The process ends. `in`: the test that ended it. */
  | { readonly exit: true; readonly in?: string }
  /** The whole file was loaded, every test is over, and each was told. */
  | { readonly over: true };

/** Holds a list of tests that do not run, each as in `begins`. */
export const leftOut = "APP_TEST_LEFT_OUT";

/** `JSON.stringify` leaves these two as they are, and whoever reads line by line ends a line at them. */
const escapedEnds = (json: string) => json.replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
/** At once, because the process can end at any moment. */
export const writeLine = (told: object) => writeSync(3, `\n${escapedEnds(JSON.stringify(told))}\n`);
