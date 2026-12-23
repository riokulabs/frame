// What the result is (RFC 12 rules 25 and 31 to 34).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapabilityReport, Problem } from "../../src/report.ts";
import { type Attempt, appResult, capabilityResult, type Known, untestable } from "../../src/result/result.ts";
import { at, broken, canceled, declared, kept, known, other, problem, sent, untested } from "./example.ts";

/** For each case: the result, the states of accent, answer and repeat, those of send and cancel, and the problems. */
type Case = [what: string, Known, before: Problem[], Attempt[], result: string, promises: string, string, unknown[]];
function compare(cases: readonly Case[]) {
  for (const [what, input, before, attempts, result, promises, operations, problems] of cases) {
    const actual = capabilityResult(input, before, attempts);
    const states = (entries: readonly { state: string }[]) => entries.map(({ state }) => state).join(", ");
    assert.deepEqual(
      [actual.result, states(actual.promises), states(actual.operations), actual.problems],
      [result, promises, operations, problems],
      what,
    );
  }
}
const all = [kept("accent"), kept("answer"), kept("repeat")];
const breaks: Attempt = { promise: "accent", calls: [sent], problems: [broken] };
const onlySend = all.map((attempt) => ({ ...attempt, calls: [sent] }));

test("S-010.1, S-010.3 gives the result, and one problem for all that is untested", () => {
  const silent: Attempt = { promise: "answer", calls: [], problems: [] };
  const hasty: Attempt = { promise: "repeat", calls: [sent, { operation: "send", answered: false }], problems: [] };
  const endless: Attempt = { promise: "repeat", calls: [{ ...canceled, answered: false }], problems: [broken] };
  const gaps = "kept, untested, untested";
  const lacking = untested(
    [
      "Not everything that comm.notify promises was tested with mail-a.",
      "The promise answer made no call.",
      "The promise repeat ended before each of its calls had an answer.",
      "No promise called the operation cancel.",
    ].join("\n"),
    "let each promise make a call and wait for the answers, and write a promise for each operation.",
  );
  const older = [kept("accent"), kept("answer")];
  compare([
    ["all kept", known, [], all, "passed", "kept, kept, kept", "called, called", []],
    ["later ones change nothing", at("1.0.0"), [], older, "passed", "kept, kept, later", "called, later", []],
    ["one broken", known, [], [breaks, ...all.slice(1)], "failed", "broken, kept, kept", "called, called", [broken]],
    [
      "three untested",
      known,
      [],
      [onlySend[0] as Attempt, silent, hasty],
      "untested",
      gaps,
      "called, untested",
      [lacking],
    ],
    [
      "and one broken",
      known,
      [],
      [breaks, silent, hasty],
      "failed",
      gaps.replace("kept", "broken"),
      "called, untested",
      [broken, lacking],
    ],
    [
      "a call without an answer",
      known,
      [],
      [...onlySend.slice(0, 2), endless],
      "failed",
      "kept, kept, broken",
      "called, called",
      [broken],
    ],
  ]);
});

test("S-010.1 names the one promise or operation that is untested", () => {
  const uncalled = untested(
    "Not everything that comm.notify promises was tested with mail-a.\nNo promise called the operation cancel.",
    "write a promise for each operation.",
  );
  const silent = untested(
    "Not everything that comm.notify promises was tested with mail-a.\nThe promise repeat made no call.",
    "let each promise make a call and wait for the answers.",
  );
  const last: Attempt = { promise: "repeat", calls: [], problems: [] };
  const attempts = [...all.slice(0, 2), last];
  compare([
    ["a promise", known, [], attempts, "untested", "kept, kept, untested", "called, called", [silent]],
    ["an operation", known, [], onlySend, "untested", "kept, kept, kept", "called, untested", [uncalled]],
  ]);
});

test("RFC 12 rule 31: what did not run is not untested", () => {
  const stopped: Attempt[] = [
    { ...kept("accent"), calls: [sent] },
    { promise: "answer", problems: [other] },
  ];
  const none = "not run, not run, not run";
  const above = at("1.2.0");
  const nobody: Known = { ...known, declared: "nobody" };
  compare([
    ["one never began", known, [], stopped, "failed", "kept, not run, not run", "called, not run", [other]],
    ["a problem before anything ran", known, [other], [], "failed", none, "not run, not run", [other]],
    ["stated above declared", above, [], [], "untested", none, "not run, not run", [untestable(above)]],
    ["nobody declares it", nobody, [], [], "untested", "", "", [untestable(nobody)]],
    ["no file of promises", { ...known, declared: undefined }, [other], [], "failed", "", "", [other]],
    ["no stated version", { ...known, states: undefined }, [other], [], "failed", "", "", [other]],
  ]);
});

test("S-010.3 an operation from before a new major version still applies, called or not", () => {
  const promises = [{ name: "answer", since: "2.0.0" }];
  const operations = [{ name: "send", since: "1.0.0" }];
  const next: Known = { ...at("2.0.0"), declared: { ...declared, version: "2.0.0", operations, promises } };
  assert.deepEqual(capabilityResult(next, [], [{ ...kept("answer"), calls: [sent] }]), {
    ...{ result: "passed", problems: [] },
    promises: [{ name: "answer", since: "2.0.0", state: "kept" }],
    operations: [{ name: "send", since: "1.0.0", state: "called" }],
  });
  const without = { ...next, declared: { ...declared, version: "2.0.0", operations } };
  assert.deepEqual(capabilityResult(without, [], []).problems, [
    untested(
      "No promise of comm.notify applies to version 2.0.0, which mail-a states.\nNo promise called the operation send.",
      "write the missing promises for this version.",
    ),
  ]);
});

test("RFC 12 rule 33: the problems stand in the order in which they came", () => {
  const said = (message: string) => problem("contract.invalid_promises", message);
  const first: Attempt = { promise: "accent", calls: [], problems: [broken, said("while stopping")] };
  const second: Attempt = { promise: "answer", calls: [], problems: [said("while stopping again")] };
  const { problems } = capabilityResult(known, [said("before b"), said("before a")], [first, second, kept("repeat")]);
  assert.deepEqual(
    problems.map(({ message }) => message.split("\n")[0]),
    [
      "before b",
      "before a",
      "mail-a breaks the promise accent of comm.notify.",
      "while stopping",
      "while stopping again",
      "Not everything that comm.notify promises was tested with mail-a.",
    ],
  );
});

test("RFC 12 rule 38: shows names from others in a written form", () => {
  const evil = "a\u001b[2J\nb";
  const names = [{ name: evil, since: "1.0.0" }];
  const from = { ...declared, package: evil, operations: names, promises: names };
  const input: Known = { ...known, capability: evil, provider: evil, declared: from };
  const table: [Known, lines: number][] = [
    [input, 3],
    [{ ...input, states: "9.0.0\n" }, 1],
    [{ ...input, declared: "nobody" }, 1],
  ];
  for (const [one, lines] of table) {
    const { problems } = capabilityResult(one, [], [{ promise: evil, calls: [], problems: [] }]);
    const shown = problems.flatMap(({ message, where, fix }) => [...message.split("\n"), ...where, fix]);
    assert.equal(shown.length, lines + 2);
    assert.doesNotMatch(shown.join(""), /\p{Cc}/u);
  }
});

test("S-010.2 never passes when a promise that applies did not run, and no problem says why", () => {
  const unknown = { ...known, declared: undefined };
  for (const run of [() => capabilityResult(known, [], [kept("accent")]), () => capabilityResult(unknown, [], [])]) {
    assert.throws(run, TypeError);
  }
});

test("S-010.4 gives the result of an app from those of its capabilities, sorted by name", () => {
  const report = (capability: string, result: CapabilityReport["result"]): CapabilityReport => ({
    ...{ capability, result, provider: { plugin: "mail-a" } },
    ...{ promises: [], operations: [], used: [], passedOver: [], problems: [] },
  });
  const passed = report("b.one", "passed");
  const lacks = report("a.two", "untested");
  const failed = report("B.one", "failed");
  const table: [problems: Problem[], capabilities: CapabilityReport[], expected: ReturnType<typeof appResult>][] = [
    [[], [], { result: "passed", capabilities: [] }],
    [[], [passed], { result: "passed", capabilities: [passed] }],
    [[], [passed, lacks], { result: "untested", capabilities: [lacks, passed] }],
    [[], [passed, lacks, failed], { result: "failed", capabilities: [failed, lacks, passed] }],
    [[other], [], { result: "failed", capabilities: [] }],
  ];
  for (const [problems, capabilities, expected] of table) {
    assert.deepEqual(appResult(problems, capabilities), expected);
  }
});
