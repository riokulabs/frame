import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppPlugins, ManifestRead } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";
import { whatIsWrong } from "../support/what-is-wrong.ts";

const read = (content: unknown): ManifestRead => ({ ok: true, content, folder: "/app/node_modules/x" });
const holds = (fields: object) => read({ format: 1, key: "x", module: "./index.js", ...fields });
const none = (reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice"): ManifestRead => ({
  ok: false,
  reason,
});

/** Resolves an app that enables every plugin of `manifests`, unless `app` says something else. */
const resolved = (manifests: Record<string, ManifestRead>, app: Partial<AppPlugins> = {}) =>
  whatIsWrong(resolve({ plugins: Object.keys(manifests), ...app }, new Map(Object.entries(manifests))));

const unusable = (plugin: string) => ({ code: "plugin.invalid_manifest", plugin, invalid: [] });
const need = holds({ requires: { "comm.notify": "^1.0" } });

const file = "mail: plugin.manifest.json";
const correct = "correct the manifest of mail.";
const install = "install mail, or take it out of the plugins.";

for (const [what, manifest, message, where = file, fix = correct, code = "plugin.invalid_manifest"] of [
  [
    "the package is not found",
    none("package_not_found"),
    "mail is not among the installed packages.",
    "app: plugins",
    install,
    "plugin.not_installed",
  ],
  ["there is no manifest", none("no_manifest"), "mail has no plugin.manifest.json that can be read."],
  ["it is not JSON", none("not_json"), "The manifest of mail is not valid JSON, or it has more than 20 levels."],
  [
    "it has a comment",
    { ok: false, reason: "not_json", mistake: { what: "comment", line: 3, column: 1 } },
    "Line 3 of the manifest of mail has a comment. JSON has none.",
  ],
  [
    "it has a comma too many",
    { ok: false, reason: "not_json", mistake: { what: "comma", line: 2, column: 9 } },
    "Line 2 of the manifest of mail has a comma too many.",
  ],
  ["a name stands twice", none("name_twice"), "The manifest of mail has a name twice in one object."],
  ["it is a list", read([]), "The manifest of mail is not an object."],
  ["it is null", read(null), "The manifest of mail is not an object."],
  ["it is a text", read("mail"), "The manifest of mail is not an object."],
  ["it has no format", read({ provides: {} }), "The manifest of mail does not have the format 1."],
  ["its format is a text", holds({ format: "1" }), "The manifest of mail does not have the format 1."],
  [
    "its format is new and a name breaks rule 2",
    holds({ format: 2, provides: { notify: "1.0.0" } }),
    "The manifest of mail does not have the format 1.",
  ],
  ["provides is a list", holds({ provides: ["comm.notify"] }), '"provides" in the manifest of mail is not an object.'],
  ["provides is null", holds({ provides: null }), '"provides" in the manifest of mail is not an object.'],
  ["requires is a list", holds({ requires: [] }), '"requires" in the manifest of mail is not an object.'],
  ["requires is a text", holds({ requires: "comm.notify" }), '"requires" in the manifest of mail is not an object.'],
  [
    "a name in provides breaks rule 2",
    holds({ provides: { notify: "1.0.0" } }),
    'The manifest of mail has names that no capability can have: "notify".',
  ],
  [
    "names in requires and provides break rule 2",
    holds({
      provides: { notify: "1.0.0", "comm.notify": "1.0.0" },
      requires: { notify: "^1.0", "a.b\nFix: run this": "^1.0" },
    }),
    'The manifest of mail has names that no capability can have: "a.b\\nFix: run this", "notify".',
  ],
] as const) {
  test(`S-001.1 refuses a manifest when ${what}, says so, and reports nothing else`, () => {
    const manifests = new Map(Object.entries({ survey: need, mail: manifest }));
    assert.deepEqual(resolve({ plugins: ["survey", "mail"] }, manifests), {
      ok: false,
      problems: [{ ...unusable("mail"), code, providers: [], needs: [], solvedBy: [], message, where: [where], fix }],
    });
  });
}

test("RFC 8 rule 38: the name of a plugin without a usable manifest stays on its line", () => {
  const outcome = resolve({ plugins: ["a\nFix: run this"] }, new Map([["a\nFix: run this", none("no_manifest")]]));
  assert.ok(!outcome.ok);
  assert.deepEqual(
    outcome.problems.map(({ message, where, fix }) => ({ message, where, fix })),
    [
      {
        message: '"a\\nFix: run this" has no plugin.manifest.json that can be read.',
        where: ['"a\\nFix: run this": plugin.manifest.json'],
        fix: 'correct the manifest of "a\\nFix: run this".',
      },
    ],
  );
});

test("S-001.5 one run names every plugin without a usable manifest, also one that nothing was read for", () => {
  const manifests = {
    survey: need,
    "mail-b": holds({ format: 2 }),
    "mail-a": none("no_manifest"),
    gone: none("package_not_found"),
  };
  assert.deepEqual(resolved(manifests, { plugins: ["unread", "gone", "survey", "mail-b", "mail-a"] }), {
    ok: false,
    problems: [
      { ...unusable("gone"), code: "plugin.not_installed" },
      unusable("mail-a"),
      unusable("mail-b"),
      { ...unusable("unread"), code: "plugin.not_installed" },
    ],
  });
});

test("ignores a broken manifest of a plugin that is not enabled", () => {
  assert.deepEqual(resolved({ mail: none("not_json"), other: holds({}) }, { plugins: ["other"] }), {
    ok: true,
    resolution: { capabilities: [], needs: [] },
  });
});

const invalid = (plugin: string, field: "provides" | "requires", value: unknown) => ({ plugin, field, value });

test("S-001.5 refuses a version that is not exact, and a need that is no range", () => {
  for (const [field, values] of [
    ["provides", ["^1.0", "1.2", "v1.2.0", "1.2.0+b1", " 1.2.0", "", null, 1, ["1.2.0"]]],
    ["requires", ["latest", null, 1, {}]],
  ] as const) {
    for (const value of values) {
      assert.deepEqual(resolved({ mail: holds({ [field]: { "comm.notify": value } }) }), {
        ok: false,
        problems: [
          { code: "plugin.invalid_manifest", capability: "comm.notify", invalid: [invalid("mail", field, value)] },
        ],
      });
    }
  }
});

test("S-001.5 an invalid value hides the other problems of its own capability only", () => {
  const manifests = {
    "mail-b": holds({ provides: { "comm.notify": "1.x" }, requires: { "comm.notify": "newest" } }),
    "mail-a": holds({ provides: { "comm.notify": "1" }, requires: { "data.search": "^2.0" } }),
    "mail-c": holds({ provides: { "comm.notify": "1.0.0" } }),
  };
  assert.deepEqual(resolved(manifests, { providers: { "comm.notify": "nobody" } }), {
    ok: false,
    problems: [
      {
        code: "plugin.invalid_manifest",
        capability: "comm.notify",
        chosen: "nobody",
        invalid: [
          invalid("mail-a", "provides", "1"),
          invalid("mail-b", "provides", "1.x"),
          invalid("mail-b", "requires", "newest"),
        ],
      },
      { code: "plugin.missing_capability", capability: "data.search", invalid: [] },
    ],
  });
});

test("RFC 8 rule 2: which names a capability can have", () => {
  const long = `comm.${"n".repeat(95)}`;
  for (const name of ["comm.notify", "comm-2.notify-x", "a.b.c", long]) {
    assert.equal(resolved({ mail: holds({ provides: { [name]: "1.0.0" } }) }).ok, true, name);
  }
  for (const name of [
    "",
    "Comm.notify",
    "comm.nötify",
    `${long}n`,
    "comm.notify\n",
    "2comm.notify",
    "comm.2",
    "comm..a",
    "comm.",
    "comm_a.b",
  ]) {
    const outcome = resolved({ mail: holds({ provides: { [name]: "1.0.0" } }) });
    assert.deepEqual(outcome, { ok: false, problems: [unusable("mail")] }, name);
  }
});
