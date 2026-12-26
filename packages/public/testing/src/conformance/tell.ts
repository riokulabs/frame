// Runs before a file with tests of an author, and tells at once what happens in it. A process can end at any moment, and
// a reporter of Node.js is too late then (RFC 33 rule 34).
import { writeSync } from "node:fs";
import { afterEach, beforeEach, getTestContext, type TestContext } from "node:test";
import { type AnswerHeard, answers, type CallHeard, calls } from "../app/app.ts";
import { comparedVariable, Recorder } from "./record.ts";
import { leftOut, type Told } from "./told.ts";

/** `JSON.stringify` leaves these two as they are, and whoever reads line by line ends a line at them. */
const escapedEnds = (json: string) => json.replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
export const tell = (told: Told) => writeSync(3, `\n${escapedEnds(JSON.stringify(told))}\n`);

const current = (): { readonly in?: string } => {
  const name = getTestContext()?.fullName;
  return name === undefined ? {} : { in: name };
};

/** The error of a test that does not run. Any other way to leave one out goes by the name, and others can have the same. */
const notRun = new Error("This test does not run.");
export const isNotRun = (error: unknown) => (error as { cause?: unknown } | undefined)?.cause === notRun;

const without: readonly string[] = JSON.parse(process.env[leftOut] ?? "[]");
const times = new Map<string, number>();
const known = new WeakMap<object, string>();

/** Only when there is a second database to compare with. */
const recorder = process.env[comparedVariable] === undefined ? undefined : new Recorder();
if (recorder !== undefined) {
  answers.subscribe((heard) => recorder.hear(heard as AnswerHeard, current().in));
}

beforeEach((test) => {
  const { fullName } = test as TestContext;
  const time = (times.get(fullName) ?? 0) + 1;
  times.set(fullName, time);
  const id = `${time}:${fullName}`;
  if (without.includes(id)) {
    throw notRun;
  }
  known.set(test, id);
  recorder?.begin(fullName);
  tell({ begins: id });
});
afterEach(async (test) => {
  const id = known.get(test);
  if (id === undefined) {
    return;
  }
  try {
    const written = await recorder?.end((test as TestContext).fullName);
    if (written !== undefined) {
      tell({ written: id, ...written });
    }
  } finally {
    tell({ ends: id });
  }
});
calls.subscribe((heard) => {
  tell({ ...(heard as CallHeard), ...current() });
});
process.on("exit", () => {
  tell({ exit: true, ...current() });
});
