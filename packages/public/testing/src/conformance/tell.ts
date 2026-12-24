// Runs before a file with tests of an author, and tells at once what happens in it. A process can end at any moment, and
// a reporter of Node.js is too late then (RFC 33 rule 34).
import { writeSync } from "node:fs";
import { afterEach, beforeEach, getTestContext } from "node:test";
import { type CallHeard, calls } from "../app/app.ts";
import type { Told } from "./told.ts";

export const tell = (told: Told) => writeSync(3, `\n${JSON.stringify(told)}\n`);

const current = () => {
  const name = getTestContext()?.fullName;
  return name === undefined ? {} : { in: name };
};

beforeEach((test) => {
  tell({ begins: test.fullName });
});
afterEach((test) => {
  tell({ ends: test.fullName });
});
calls.subscribe((heard) => {
  tell({ ...(heard as CallHeard), ...current() });
});
process.on("exit", () => {
  tell({ exit: true, ...current() });
});
