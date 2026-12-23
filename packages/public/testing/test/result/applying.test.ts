// Which promises and operations apply, and when nothing runs (RFC 12 rules 13, 14 and 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContractProblem } from "../../src/report.ts";
import { applying, type Known, untestable } from "../../src/result/result.ts";
import { at, declared, known, untested } from "./example.ts";

test("S-010.3 says for each pair of versions whether a promise and an operation apply", () => {
  const table: [since: string, states: string, promise: string, operation: string][] = [
    ["1.0.0", "1.0.0", "applies", "applies"],
    ["1.0.0", "1.1.0", "applies", "applies"],
    ["1.1.0", "1.0.0", "later", "later"],
    ["1.1.0", "1.1.0", "applies", "applies"],
    ["1.0.0", "2.0.0", "earlier", "applies"],
    ["2.0.0", "1.1.0", "later", "later"],
    ["0.3.0", "0.3.5", "applies", "applies"],
    ["0.3.5", "0.3.0", "later", "later"],
    ["0.3.0", "0.4.0", "earlier", "applies"],
    ["1.1.0", "1.1.0-beta.1", "applies", "applies"],
    ["1.2.0", "1.1.0-beta.1", "later", "later"],
  ];
  for (const [since, version, promise, operation] of table) {
    const one = [{ name: "send", since }];
    assert.deepEqual(
      applying({ ...at(version), declared: { ...declared, operations: one, promises: one } }),
      { promises: [{ name: "send", since, state: promise }], operations: [{ name: "send", since, state: operation }] },
      `since ${since}, states ${version}`,
    );
  }
});

test("S-010.1, S-010.3 nothing runs without a package, without a promise that applies, or above the declared version", () => {
  const nobody: ContractProblem = {
    code: "contract.untested",
    plugins: ["mail-a"],
    message: "No package that counts for this run declares comm.notify, so nothing says what mail-a has to do.",
    where: ['mail-a: provides["comm.notify"]'],
    fix: "add the package that declares it to the package.json, or name it for this run.",
  };
  const none = (version: string) =>
    untested(
      `No promise of comm.notify applies to version ${version}, which mail-a states.`,
      "write the missing promises for this version.",
    );
  const above: ContractProblem = {
    ...untested("mail-a states version 1.2.0 of comm.notify, but @example/notify declares it only at 1.1.0.", ""),
    fix: "update @example/notify.",
  };
  const table: [what: string, Known, ContractProblem | undefined][] = [
    ["nobody declares it", { ...known, declared: "nobody" }, nobody],
    ["no promises", { ...known, declared: { ...declared, promises: [] } }, none("1.1.0")],
    ["none since 2.0.0", { ...at("2.0.0"), declared: { ...declared, version: "2.0.0" } }, none("2.0.0")],
    ["stated above declared", at("1.2.0"), above],
    ["a beta of the declared version", at("1.1.0-beta.1"), undefined],
    ["declared as a beta", { ...known, declared: { ...declared, version: "1.1.0-beta.1" } }, undefined],
    ["newest promise older than both", { ...at("1.2.0"), declared: { ...declared, version: "1.2.0" } }, undefined],
    ["the stated version cannot be read", { ...known, states: undefined }, undefined],
    ["the file of promises cannot be read", { ...known, declared: undefined }, undefined],
  ];
  for (const [what, input, expected] of table) {
    assert.deepEqual(untestable(input), expected, what);
  }
});
