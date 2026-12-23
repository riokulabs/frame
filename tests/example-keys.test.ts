// A key from a page of ours never protects an app, also without the word in front (RFC 31 rule 8).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** The documents, and each folder with examples or templates. */
const isForReaders = (path: string) =>
  /^(?:docs\/|README\.md$|tests\/fixtures\/)|(?:^|\/)(?:examples?|templates?)\//u.test(path);

/** Each value that these texts give to `core.appKey`, or to the variable that it names. One may name it for another. */
function keysIn(texts: readonly string[]): string[] {
  const text = texts.join("\n");
  const ofSetting = /(?:APP__CORE__APP_KEY|["']?\bappKey["']?)["']?[ \t]*[=:][ \t]*["']?([^\s"'`,|]+)/gu;
  const given = [...text.matchAll(ofSetting)].map(([, value = ""]) => value);
  const named = given.flatMap((value) => /^env:(\w+)$/u.exec(value)?.[1] ?? []);
  const ofVariables = [...new Set(named)].flatMap((name) =>
    [...text.matchAll(new RegExp(`\\b${name}["']?[ \\t]*[=:][ \\t]*["']?([^\\s"'\`,|]+)`, "gu"))].map(
      ([, value = ""]) => value,
    ),
  );
  // A reference is no key, and neither is what a command makes on the computer of the reader, or three dots.
  return [...given, ...ofVariables].filter((value) => !/^(?:env:|file:|\$|\W+$)/u.test(value));
}
const isHarmless = (key: string) => key.startsWith("example-") && Buffer.byteLength(key.slice("example-".length)) < 32;

test("RFC 31 rule 8: every key in our guides, examples and templates begins with example- and is too short without it", () => {
  const paths = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" }).split("\0");
  const read = paths.filter(isForReaders);
  assert.ok(read.includes("docs/guides/first-app.md"));
  const keys = keysIn(read.map((path) => readFileSync(join(root, path), "utf8")));
  assert.deepEqual(
    keys.filter((key) => !isHarmless(key)),
    [],
  );
});

test("RFC 31 rule 8: a key is found in each form in which a page can show it", () => {
  const long = "k".repeat(32);
  for (const [texts, key] of [
    [[`APP__CORE__APP_KEY=${long}`], long],
    [[`"appKey": "${long}"`], long],
    [["APP__CORE__APP_KEY=env:APP_KEY", `export APP_KEY='${long}'`], long],
    [['{ "core": { "appKey": "env:SECRET" } }', `      SECRET: "example-${long}"`], `example-${long}`],
  ] as const) {
    assert.deepEqual(keysIn(texts), [key]);
    assert.equal(isHarmless(key), false);
  }
  assert.deepEqual(keysIn(["APP__CORE__APP_KEY=env:APP_KEY", "APP_KEY=$(openssl rand -base64 32)"]), []);
  assert.equal(isHarmless(`example-${"k".repeat(31)}`), true);
});
