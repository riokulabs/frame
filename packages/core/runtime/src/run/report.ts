// What a running app writes: its problems, and that it is running (RFC 11 rules 31 and 35, RFC 54).
import { writeSync } from "node:fs";
import { type EntryProblem, type LoadProblem, type RunProblem, safeText } from "@unpublished/contracts";
import type { ListenProblem } from "@unpublished/http";
import { inWords, waitingInWords, warningInWords } from "@unpublished/kernel";
import type { AppProblem, PreparedApp, TypesProblem } from "../prepare/prepare.ts";
import type { KeyWarning } from "./app-key.ts";
import type { OpenProblem } from "./open.ts";
import type { ReleaseWarning } from "./release.ts";

type Output = 1 | 2;
const longestPause = 1_000; // Milliseconds. A reader that takes nothing for so long does not hold up the end.

/** Writes all of it before it returns, because the process may end right after. A pipe takes only a part at a time. */
export function write(output: Output, text: string): void {
  const bytes = Buffer.from(text);
  let written = 0;
  let last = performance.now();
  while (written < bytes.length) {
    try {
      written += writeSync(output, bytes, written);
      last = performance.now();
    } catch (error) {
      const isFull = error instanceof Error && "code" in error && error.code === "EAGAIN";
      if (!isFull || performance.now() - last > longestPause) {
        return; // Nobody reads it any more.
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

/** What to do about a problem, in place of its own `fix`. */
export type FixOf = (problem: { readonly code: string; readonly fix: string }) => string;

const ownFix: FixOf = ({ fix }) => fix;

export type Warning = LoadProblem | KeyWarning | TypesProblem | ReleaseWarning | EntryProblem;
/** Why an app does not start or stop. */
export type LifeProblem = AppProblem | OpenProblem | RunProblem | ListenProblem;

/** The warnings stand last, beside the problems that one of them may explain. */
export const report = (
  problems: readonly LifeProblem[],
  warnings: readonly Warning[] = [],
  fixOf: FixOf = ownFix,
): void =>
  write(
    2,
    [...problems.map((problem) => inWords({ ...problem, fix: fixOf(problem) })), ...warnings.map(warningInWords)].join(
      "",
    ),
  );

/** Why the app waits (RFC 20 rule 40). */
export const sayWaiting = (problem: Parameters<typeof waitingInWords>[0], fixOf: FixOf = ownFix): void =>
  write(2, waitingInWords({ ...problem, fix: fixOf(problem) }));

/** In development, with where it answers and how long the start took. */
export function runningInWords(app: string, at?: { readonly address: string; readonly milliseconds: number }): string {
  const more = at && ` at ${safeText(at.address)}, after ${(at.milliseconds / 1000).toFixed(1)} seconds`;
  return `${safeText(app)} is running${more ?? ""}\n`;
}

export function sayResting(hooks: PreparedApp["resting"]): void {
  for (const { id, on } of hooks) {
    const why =
      on === undefined
        ? "rests, because the app does not have the plugin that it is about"
        : `on ${safeText(on)} rests, because the app has no plugin ${safeText(on.split(".", 1).join())}`;
    write(2, `The hook ${id} ${why}.\n`);
  }
}
