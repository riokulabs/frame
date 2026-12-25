// The registry with a kind that only this test has. No file that loads or compares had to change for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineKind, type RegistryEntry } from "@unpublished/contracts";
import { prepareEntries } from "@unpublished/kernel";

interface Greeting {
  readonly kind: "greeting";
  readonly name: string;
  readonly text: string;
}
interface Known {
  readonly forbidden: string;
}
const greeting = (name: string, text: string): Greeting => ({ kind: "greeting", name, text });

const greetings = defineKind<Greeting, ReadonlyMap<string, string>, Known>({
  kind: "greeting",
  fromPlugins: true,
  derive: ({ name, owner, file, definition }) =>
    definition.text.endsWith("!") ? [{ kind: "shout", name: `${name}.loud`, owner, file, definition: {} }] : [],
  manifest: ({ definition }) => ({ letters: definition.text.length }),
  check: (entries, { forbidden }) =>
    entries
      .filter(({ definition }) => definition.text === forbidden)
      .map(({ name, file }) => ({
        code: "greeting.invalid",
        message: `${name} is rude.`,
        where: [file],
        fix: "smile.",
      })),
  notes: () => [],
  prepare: (entries) => new Map(entries.map(({ name, definition }) => [name, definition.text])),
});
const shouts = defineKind<unknown, number, Known>({
  kind: "shout",
  fromPlugins: false,
  derive: () => [],
  manifest: () => ({}),
  check: () => [],
  notes: (entries) =>
    entries.map(({ name, file }) => ({
      code: "shout.heard",
      message: name.slice(0, 200),
      where: [file],
      fix: "none.",
    })),
  prepare: (entries) => entries.length,
});
const kinds = [greetings, shouts];
const app = { forbidden: "Go away" };
const entry = (owner: string, file: string, definition: Greeting): RegistryEntry => ({
  kind: "greeting",
  name: definition.name,
  owner,
  file,
  definition,
});

test("what a plugin brings is compared with its manifest, and all problems of all kinds come together", () => {
  const result = prepareEntries({
    kinds,
    app,
    entries: [
      entry("app", "app.ts", greeting("bye", "Go away")),
      entry("nice", "nice.js", greeting("fits", "Hi")),
      entry("nice", "nice.js", greeting("other", "Good day")),
      entry("nice", "nice.js", greeting("new", "Hey!")),
    ],
    manifests: new Map([
      [
        "nice",
        new Map([
          [
            "greeting",
            new Map([
              ["fits", { letters: 2 }],
              ["other", { letters: 3 }],
              ["gone", { letters: 1 }],
            ]),
          ],
        ]),
      ],
    ]),
  });
  assert.ok(!result.ok);
  assert.deepEqual(
    result.problems.map(({ code, message, where }) => [code, message, where]),
    [
      [
        "plugin.manifest_mismatch",
        'The manifest of nice names the greeting "gone", and its code does not have it.',
        ["nice: plugin.manifest.json"],
      ],
      [
        "plugin.manifest_mismatch",
        'The code of nice has the greeting "new", and its manifest does not name it.',
        ["nice.js"],
      ],
      [
        "plugin.manifest_mismatch",
        'The code of nice and its manifest do not say the same about the greeting "other".',
        ["nice.js"],
      ],
      [
        "plugin.manifest_mismatch",
        'The plugin nice brings the shout "new.loud". Only the app itself can have one.',
        ["nice.js"],
      ],
      ["greeting.invalid", "bye is rude.", ["app.ts"]],
    ],
  );
});

test("a problem with a secret in its text is told without the text", () => {
  const entries = [entry("app", "a.ts", greeting("hunter2", "Go away"))];
  const result = prepareEntries({ kinds, app, entries, holdsSecret: (text) => text.includes("hunter2") });
  assert.ok(!result.ok);
  assert.deepEqual(result.problems, [
    {
      code: "greeting.invalid",
      message: "The text of the problem is left out, because it contains a secret.",
      where: ["a.ts"],
      fix: "take the secret out of this file. Then the problem is shown.",
    },
  ]);
});

test("(S) a note with a secret is told without its text, also if the text was cut inside of the secret", () => {
  const secret = "hunter2".repeat(40);
  const holdsSecret = (text: string) => text.includes(secret);
  for (const name of [`a-${secret}`, `a-${secret}`.slice(0, -1)]) {
    const result = prepareEntries({
      kinds,
      app,
      entries: [entry("app", "a.ts", greeting(name, "Hello!"))],
      holdsSecret,
    });
    assert.ok(result.ok);
    assert.equal(JSON.stringify(result.notes).includes("hunter2"), !holdsSecret(name));
    assert.deepEqual(result.notes[0]?.where, ["a.ts"]);
  }
});
