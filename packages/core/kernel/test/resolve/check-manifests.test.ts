import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppPlugins, ManifestRead } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";

const read = (content: unknown): ManifestRead => ({ ok: true, content, folder: "/app/node_modules/x" });
const holds = (fields: object) => read({ format: 1, key: "x", module: "./index.js", ...fields });
const none = (reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice"): ManifestRead => ({
  ok: false,
  reason,
});

/** Resolves an app that enables every plugin of `manifests`, unless `app` says something else. */
const resolved = (manifests: Record<string, ManifestRead>, app: Partial<AppPlugins> = {}) =>
  resolve({ plugins: Object.keys(manifests), ...app }, new Map(Object.entries(manifests)));

const unusable = (plugin: string) => ({ code: "plugin.invalid_manifest", plugin, invalid: [] });
const need = holds({ requires: { "comm.notify": "^1.0" } });

for (const [what, manifest] of [
  ["the package is not found", none("package_not_found")],
  ["there is no manifest", none("no_manifest")],
  ["it is not JSON", none("not_json")],
  ["a name stands twice", none("name_twice")],
  ["it is a list", read([])],
  ["it is null", read(null)],
  ["it is a text", read("mail")],
  ["it has no format", read({ provides: {} })],
  ["its format is a text", holds({ format: "1" })],
  ["provides is a list", holds({ provides: ["comm.notify"] })],
  ["provides is null", holds({ provides: null })],
  ["requires is a list", holds({ requires: [] })],
  ["requires is a text", holds({ requires: "comm.notify" })],
  ["a name in provides breaks rule 2", holds({ provides: { notify: "1.0.0" } })],
  ["a name in requires breaks rule 2", holds({ requires: { notify: "^1.0" } })],
] as const) {
  test(`S-001.1 refuses a manifest when ${what}, and reports nothing else`, () => {
    assert.deepEqual(resolved({ survey: need, mail: manifest }), { ok: false, problems: [unusable("mail")] });
  });
}

test("S-001.5 one run names every plugin without a usable manifest, also one that nothing was read for", () => {
  const manifests = { survey: need, "mail-b": holds({ format: 2 }), "mail-a": none("no_manifest") };
  assert.deepEqual(resolved(manifests, { plugins: ["unread", "survey", "mail-b", "mail-a"] }), {
    ok: false,
    problems: [unusable("mail-a"), unusable("mail-b"), unusable("unread")],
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
