// Runs before a file with tests of an author, and tells at once what happens in it. A process can end at any moment, and
// a reporter of Node.js is too late then (RFC 33 rule 34).
import { writeSync } from "node:fs";
import { afterEach, beforeEach, getTestContext, type TestContext } from "node:test";
import { type CallHeard, calls } from "../app/app.ts";
import { leftOut, type Told } from "./told.ts";

export const tell = (told: Told) => writeSync(3, `\n${JSON.stringify(told)}\n`);

const current = () => {
  const name = getTestContext()?.fullName;
  return name === undefined ? {} : { in: name };
};

/** The error of a test that does not run. Any other way to leave one out goes by the name, and others can have the same. */
const notRun = new Error("This test does not run.");
export const isNotRun = (error: unknown) => (error as { cause?: unknown } | undefined)?.cause === notRun;

const without: readonly string[] = JSON.parse(process.env[leftOut] ?? "[]");
const times = new Map<string, number>();
const known = new WeakMap<object, string>();

beforeEach((test) => {
  const { fullName } = test as TestContext;
  const time = (times.get(fullName) ?? 0) + 1;
  times.set(fullName, time);
  const id = `${time}:${fullName}`;
  if (without.includes(id)) {
    throw notRun;
  }
  known.set(test, id);
  tell({ begins: id });
});
afterEach((test) => {
  const id = known.get(test);
  if (id !== undefined) {
    tell({ ends: id });
  }
});
calls.subscribe((heard) => {
  tell({ ...(heard as CallHeard), ...current() });
});
process.on("exit", () => {
  tell({ exit: true, ...current() });
});
