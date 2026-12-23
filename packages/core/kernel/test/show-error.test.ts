import assert from "node:assert/strict";
import { test } from "node:test";
import { showError } from "../src/show-error.ts";

const more = "This error holds more, which is left out here.";
const hidden = "secret@example.com";
const noSecret = () => false;
const at = (place: string) => `\n    at ${place}`;

/** An error with a stack as Node.js writes it. */
function errorAt(message: string, frames: string, options?: ErrorOptions): Error {
  const error = new Error(message, options);
  error.stack = `Error: ${message}${frames}`;
  return error;
}
const place = (line: number) => `file:///app/index.js:${line}:7`;
const says = (...texts: string[]) =>
  texts.map((text, index) => `${index === 0 ? "" : "The cause: "}survey says: ${text}`);

/** Errors inside each other: "0" is the outer one. */
const chain = (length: number, index = 0): Error =>
  errorAt(String(index), at(place(index + 1)), index + 1 < length ? { cause: chain(length, index + 1) } : undefined);
const inItself = errorAt("x", at(place(1)));
inItself.cause = inItself;
const changed = errorAt("before", at(place(1)));
changed.message = "after";

const cases: [what: string, error: unknown, lines: string[], places: string[]][] = [
  ["an error", errorAt("x", at(`f (${place(1)})`) + at(place(2))), says("x"), [place(1)]],
  [
    "one from inside Node.js, called by a plugin",
    errorAt("x", at("node:fs:1:2") + at("Array.map (<anonymous>)") + at(`async f (${place(3)})`)),
    says("x"),
    [place(3)],
  ],
  ["a place with brackets", errorAt("x", at("new A (/app (1)/index.cjs:1:7)")), says("x"), ["/app (1)/index.cjs:1:7"]],
  [
    "a place with odd characters",
    errorAt("x", at("/app/é/index.cjs:1:7")),
    says("x"),
    ['/app/"\\u00e9"/index.cjs:1:7'],
  ],
  [
    "a message with a line that looks like a place",
    errorAt(`x${at(`f (file:///${hidden}:1:1)`)}`, at(place(1))),
    says(`"x\\n    at f (file:///${hidden}:1:1)"`),
    [place(1)],
  ],
  ["a place behind async", errorAt("x", at(`async ${place(1)}`)), says("x"), [place(1)]],
  ["a message that was changed", changed, says("after"), [place(1)]],
  ["a property", Object.assign(errorAt("x", ""), { detail: hidden }), [...says("x"), more], []],
  [
    "a property of the cause",
    errorAt("x", "", { cause: Object.assign(errorAt("y", at(place(2))), { detail: hidden }) }),
    [...says("x", "y"), more],
    [place(2)],
  ],
  ["errors in an AggregateError", new AggregateError([new Error(hidden)], "x"), [...says("x"), more], ["here"]],
  ["a cause that is no error", errorAt("x", "", { cause: { detail: hidden } }), [...says("x"), more], []],
  ["three causes", chain(4), says("0", "1", "2", "3"), [1, 2, 3, 4].map(place)],
  ["a fourth cause", chain(5), [...says("0", "1", "2", "3"), more], [1, 2, 3, 4].map(place)],
  ["an error that is its own cause", inItself, [...says("x", "x", "x", "x"), more], Array(4).fill(place(1))],
  ["a text", "x", says("x"), []],
  ["undefined", undefined, says("undefined"), []],
  ["an object", { message: hidden }, says("[object Object]"), []],
  [
    "a stack that throws",
    Object.defineProperty(new Error("x"), "stack", {
      get() {
        throw new Error(hidden);
      },
    }),
    says("x"),
    [],
  ],
  [
    "a message that throws",
    Object.defineProperty(errorAt("x", ""), "message", {
      get() {
        throw new Error(hidden);
      },
    }),
    says("an error that cannot be shown"),
    [],
  ],
];
for (const [what, error, lines, places] of cases) {
  test(`RFC 11 rules 26 to 29: shows ${what}`, () => {
    const shown = showError("survey", error, noSecret);
    assert.deepEqual(shown.text.split("\n"), lines);
    // This file is the place of an error that was made without a stack of its own.
    assert.deepEqual(
      shown.places.map((found) => (found.includes("show-error.test.ts") ? "here" : found)),
      places,
    );
  });
}

test("RFC 11 rule 28: a long line in a message that was changed does not hold up the process", () => {
  const error = errorAt(`x\n    at ${" (:1:1".repeat(8_000)}`, at(place(1)));
  error.message = "after";
  const before = performance.now();
  assert.deepEqual(showError("survey", error, noSecret).places, [place(1)]);
  assert.ok(performance.now() - before < 500);
});

test("RFC 11 rule 30: the name of the plugin is shown in its safe form too", () => {
  assert.equal(showError("a\nb", "x", noSecret).text, '"a\\nb" says: x');
});
