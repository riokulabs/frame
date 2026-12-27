import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { readImports } from "../source.ts";
import { checkPlaces, checkSettingsOfNpm, npmFolders, npmPackages } from "./comparison.ts";
import { checkPackageAge } from "./package-age.ts";

const root = join(import.meta.dirname, "../../..");
const integrity = `sha512-${"a".repeat(86)}==`;
const entry = (name: string, version: string, more: object = {}) => ({
  version,
  resolved: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
  integrity,
  ...more,
});
const manifest = { name: "payload-comparison", private: true, type: "module", dependencies: { payload: "3.95.0" } };
const ofRoot = { name: "payload-comparison", dependencies: { payload: "3.95.0" } };
const entries: Record<string, object> = {
  "": ofRoot,
  "node_modules/payload": entry("payload", "3.95.0", { dependencies: { "@a/b": "^1.0.0" }, hasInstallScript: true }),
  "node_modules/@a/b": entry("@a/b", "1.0.0", { workspaces: ["x"], optional: true }),
  "node_modules/payload/node_modules/@a/b": entry("@a/b", "2.0.0-beta.1", { dev: true }),
};
const lock = (changes: Record<string, object> = {}, top: object = {}) =>
  JSON.stringify({
    ...{ name: "payload-comparison", lockfileVersion: 3, requires: true },
    packages: { ...entries, ...changes },
    ...top,
  });
const read = (changes: Record<string, object>, top: object = {}, own: object = {}) =>
  npmPackages(JSON.stringify({ ...manifest, ...own }), lock(changes, top)).problems;

test("reads every package of the lock file of npm, also one inside another", () => {
  assert.deepEqual(npmPackages(JSON.stringify(manifest), lock()), {
    problems: [],
    packages: [
      { name: "payload", version: "3.95.0" },
      { name: "@a/b", version: "1.0.0" },
      { name: "@a/b", version: "2.0.0-beta.1" },
    ],
  });
});

const payload = (more: object) => ({ "node_modules/payload": entry("payload", "3.95.0", more) });
const tarball = "https://registry.npmjs.org/payload/-/payload-3.95.0.tgz";
const refusedEntries: Record<string, [Record<string, object>, RegExp]> = {
  "another address": [payload({ resolved: "https://example.com/payload-3.95.0.tgz" }), /"resolved"/],
  "an address that only begins like the right one": [
    payload({ resolved: tarball.replace(".org", ".org.example.com") }),
    /"resolved"/,
  ],
  "an address without TLS": [payload({ resolved: tarball.replace("https", "http") }), /"resolved"/],
  "git+": [payload({ resolved: "git+https://github.com/a/payload.git#1" }), /"resolved"/],
  "file:": [payload({ resolved: "file:payload-3.95.0.tgz" }), /"resolved"/],
  "another package of the registry": [payload({ resolved: tarball.replaceAll("payload", "other") }), /"resolved"/],
  "another version of the package": [payload({ resolved: tarball.replace("3.95.0", "3.95.1") }), /"resolved"/],
  "no address": [payload({ resolved: undefined }), /"resolved"/],
  "no integrity": [payload({ integrity: undefined }), /"integrity"/],
  "an integrity of sha1": [payload({ integrity: "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=" }), /"integrity"/],
  "two integrities": [payload({ integrity: `${integrity} ${integrity}` }), /"integrity"/],
  "a package that is really another one": [payload({ name: "other" }), /"name"/],
  "a link": [{ "node_modules/payload": { resolved: "../payload", link: true } }, /"link"/],
  "a field that nobody knows": [payload({ tarball }), /"tarball"/],
  "a version that is none": [{ "node_modules/payload": entry("payload", "latest") }, /"version"/],
  "a folder beside node_modules": [{ "packages/x": entry("x", "1.0.0") }, /"packages\/x"/],
  ...Object.fromEntries(
    ["dependencies", "optionalDependencies", "peerDependencies"].flatMap((field) => [
      [
        `an address in "${field}"`,
        [payload({ [field]: { "@a/b": "http://192.0.2.1/b.tgz" } }), new RegExp(`"${field}"`)],
      ],
      [`a list as "${field}"`, [payload({ [field]: ["http://192.0.2.1/b.tgz"] }), new RegExp(`"${field}"`)]],
    ]),
  ),
  "a dependency without an entry": [payload({ dependencies: { missing: "^1.0.0" } }), /"missing"/],
  "a dependency whose entry stands inside another package": [
    {
      "node_modules/payload/node_modules/c": entry("c", "1.0.0"),
      "node_modules/d": entry("d", "1.0.0", { dependencies: { c: "1" } }),
    },
    /"c"/,
  ],
  "a way out of node_modules": [{ "node_modules/../x": entry("x", "1.0.0") }, /"node_modules\/\.\.\/x"/],
  "workspaces in the root entry": [{ "": { ...ofRoot, workspaces: ["x"] } }, /"workspaces"/],
  "overrides in the root entry": [{ "": { ...ofRoot, overrides: {} } }, /"overrides"/],
  "scripts in the root entry": [{ "": { ...ofRoot, scripts: {} } }, /"scripts"/],
  "a root entry that asks for another version": [{ "": { ...ofRoot, dependencies: { payload: "3.94.0" } } }, /payload/],
};
for (const [what, [changes, message]] of Object.entries(refusedEntries)) {
  test(`(S) refuses in the lock file of npm: ${what}`, () => {
    const problems = read(changes);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0] ?? "", /^comparisons\/payload\/package-lock\.json: /u);
    assert.match(problems[0] ?? "", message);
  });
}

test("(S) in an entry, only a range of versions is accepted for another package", () => {
  const asks = (range: unknown) => read(payload({ dependencies: { "@a/b": range } })).length;
  const ranges = [
    "1",
    "1.x",
    "*",
    "^1.0.0 || ~2.1",
    ">= 1.2.3 < 3",
    "1.0.0 - 2.0.0",
    "2.0.0-beta.1",
    "^19.0.0-0",
    "=1.0.0",
  ];
  assert.deepEqual(
    ranges.filter((range) => asks(range) !== 0),
    [],
  );
  const others = [
    ...["http://192.0.2.1/b.tgz", "git+ssh://git@example.com/b.git", "git@example.com:b.git", "someone/b", "file:b"],
    ...["npm:other@1.0.0", "../b", "latest", "1.0.0-b.tgz", "1.0.0-b.TAR", "1.0.0-b.tar.gz", "1 || someone/b", 1, null],
  ];
  assert.deepEqual(
    others.filter((other) => asks(other) !== 1),
    [],
  );
});

test("npm finds a dependency inside the package, beside it, or further out", () => {
  const inner = "node_modules/payload/node_modules/c";
  const asking = { dependencies: { "@a/b": "2.0.0-beta.1", d: "1", e: "1" } };
  const more = { [inner]: entry("c", "1.0.0", asking), [`${inner}/node_modules/d`]: entry("d", "1.0.0") };
  assert.deepEqual(read({ ...more, "node_modules/e": entry("e", "1.0.0") }), []);
});

test("(S) refuses a lock file of another version, with an unknown part, or that is no JSON", () => {
  assert.match(read({}, { lockfileVersion: 2 }).join("\n"), /"lockfileVersion"/);
  assert.match(read({}, { dependencies: {} }).join("\n"), /"dependencies"/);
  assert.match(read({}, { packages: undefined }).join("\n"), /"packages"/);
  assert.match(npmPackages(JSON.stringify(manifest), "{").problems.join("\n"), /^comparisons\/payload\/package-lock/);
});

test("(S) refuses a package.json that asks for more than the lock file has, or is not private", () => {
  const both = { payload: "3.95.0", next: "16.4.5" };
  assert.match(read({}, {}, { dependencies: both }).join("\n"), /"next"/);
  const missing = read({ "": { ...ofRoot, dependencies: both } }, {}, { dependencies: both });
  assert.match(missing.join("\n"), /has no "node_modules\/next"/);
  for (const version of ["npm:other@1.0.0", "3.95.0-b.tgz"]) {
    const other = { dependencies: { payload: version } };
    assert.ok(
      read({ "": { ...ofRoot, ...other } }, {}, other)
        .join("\n")
        .includes(`"${version}"`),
      version,
    );
  }
  assert.match(read({}, {}, { private: false }).join("\n"), /"private": true/);
  for (const field of ["workspaces", "overrides", "scripts"]) {
    assert.match(read({}, {}, { [field]: {} }).join("\n"), new RegExp(`package\\.json: remove "${field}"`), field);
  }
});

test("(S) refuses each other line in the .npmrc of the folder, and a missing one", () => {
  const right = "ignore-scripts=true\nmin-release-age=7\n";
  assert.deepEqual(checkSettingsOfNpm(right), []);
  for (const wrong of [
    "",
    "ignore-scripts=true\n",
    "ignore-scripts=true\nmin-release-age=6\n",
    `${right}ignore-scripts=false\n`,
    `${right}ignore-scripts=true\n`,
    `${right}registry=https://example.com/\n`,
    right.replace("\n", "\rregistry=https://example.com/\n"),
  ]) {
    assert.equal(checkSettingsOfNpm(wrong).length, 1, JSON.stringify(wrong));
  }
});

const own = ["package.json", "package-lock.json", ".npmrc"].map((file) => `comparisons/payload/${file}`);
test("accepts the folder with its three files, with only a README.md, and without it", () => {
  const code = ["comparisons/payload/data.ts", "comparisons/payload/with-payload/tsconfig.json"];
  const second = own.map((file) => file.replace("payload", "fastify-and-nestjs"));
  for (const files of [[...own, ...code], second, ["comparisons/payload/README.md"], ["comparisons/README.md"], []]) {
    assert.deepEqual(checkPlaces(["package.json", ".npmrc", "pnpm-lock.yaml", ...files]), []);
  }
});

for (const file of [
  ...["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb", "deno.lock"],
  ...["packages/core/data/pnpm-lock.yaml", "comparisons/payload/npm-shrinkwrap.json", "tests/package-lock.json"],
  ...["comparisons/payload/with-payload/package.json", "comparisons/payload/test/.npmrc", "comparisons/package.json"],
  ...["comparisons/other/a.ts", "comparisons/other/README.md", "comparisons/a.ts", "comparisons/payload"],
]) {
  test(`(S) refuses at this place: ${file}`, () => {
    const problems = checkPlaces([...own, "pnpm-lock.yaml", file]);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0]?.startsWith(`${file}: `), problems[0]);
  });
}

test("(S) refuses the folder when one of its three files is missing", () => {
  for (const missing of own) {
    const problems = checkPlaces(own.filter((file) => file !== missing));
    assert.equal(problems.length, 1);
    assert.ok(problems[0]?.startsWith(`${missing} is missing`), problems[0]);
  }
});

/** The settings of this repository, and the folder as it could be. */
function repository(t: TestContext, files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "comparison-"));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc"]) {
    cpSync(join(root, file), join(folder, file));
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  execFileSync("git", ["init", "--quiet", folder]);
  return folder;
}
const old = "2020-01-01T00:00:00Z";
/** Every version is old, but for `young`. */
const datesBut = (young: string) => async (name: string) =>
  new Proxy({}, { get: (_, version) => (`${name}@${String(version)}` === young ? new Date().toISOString() : old) });
const right = { [own[0] ?? ""]: JSON.stringify(manifest), [own[1] ?? ""]: lock() };
const settings = { [own[2] ?? ""]: "ignore-scripts=true\nmin-release-age=7\n" };

test("(S) a version in the folder that is too young is refused, also one inside another package", async (t) => {
  // What an install of Payload leaves in the folder is not in git, so nothing of it counts.
  const installed = { ".gitignore": "node_modules/\n", "comparisons/payload/node_modules/a/yarn.lock": "" };
  const folder = repository(t, { ...right, ...settings, ...installed });
  assert.deepEqual((await checkPackageAge(folder, datesBut(""))).problems, []);
  for (const young of ["payload@3.95.0", "@a/b@1.0.0", "@a/b@2.0.0-beta.1"]) {
    const { problems } = await checkPackageAge(folder, datesBut(young));
    assert.equal(problems.length, 1, young);
    assert.ok(problems[0]?.startsWith(`${young} was published on `), problems[0]);
  }
  const { problems } = await checkPackageAge(folder, async (name) => (name === "payload" ? {} : datesBut("")(name)));
  assert.deepEqual(problems, ["payload@3.95.0: the registry gives no publishing date. Use another version."]);
});

test("(S) names what is wrong in both lock files at once", async (t) => {
  const folder = repository(t, { ...right, ...settings, [own[1] ?? ""]: lock(payload({ name: "other" })) });
  writeFileSync(join(folder, "pnpm-lock.yaml"), "lockfileVersion: '10.0'\n");
  const { problems } = await checkPackageAge(folder, datesBut(""));
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.match(problems[0] ?? "", /^pnpm-lock\.yaml has lockfileVersion/);
  assert.match(problems[1] ?? "", /^comparisons\/payload\/package-lock\.json: /);
});

test("(S) the age step loads only Node.js and files of the checks, because it runs before the install", () => {
  const seen = new Map<string, string>();
  const visit = (file: string) => {
    if (!seen.has(file)) {
      seen.set(file, readFileSync(join(root, file), "utf8"));
      for (const { from = "" } of readImports({ [file]: seen.get(file) ?? "" })) {
        assert.match(from, /^(?:node:|\.\.?\/)/u, file);
        if (from.startsWith(".")) {
          visit(join(dirname(file), from));
        }
      }
    }
  };
  visit("scripts/check/package-age/package-age.ts");
  assert.ok(seen.has("scripts/check/package-age/comparison.ts"));
  assert.ok([...seen.keys()].every((file) => file.startsWith("scripts/check/")));
});

test("(S) the folder for tests inside other servers follows the same rules", () => {
  const [own, locked, settings] = ["package.json", "package-lock.json", ".npmrc"].map(
    (file) => `tests/servers/${file}`,
  );
  const files = {
    [own as string]: JSON.stringify(manifest),
    [settings as string]: "ignore-scripts=true\nmin-release-age=7\n",
  };
  const problemsOf = (texts: Record<string, string>) =>
    npmFolders(Object.keys(texts), (file) => texts[file] ?? assert.fail(file)).problems;
  assert.deepEqual(problemsOf({ ...files, [locked as string]: lock() }), []);
  assert.deepEqual(problemsOf(files), [`${locked} is missing. ${own}, ${locked}, ${settings} belong together.`]);
  const elsewhere = lock({
    "node_modules/payload": { ...entries["node_modules/payload"], resolved: "https://evil.example/p.tgz" },
  });
  assert.deepEqual(problemsOf({ ...files, [locked as string]: elsewhere }), [
    `${locked}: "node_modules/payload": "resolved" must be https://registry.npmjs.org/payload/-/payload-3.95.0.tgz`,
  ]);
  assert.equal(problemsOf({ ...files, [locked as string]: lock(), "tests/servers/next/.npmrc": "" }).length, 1);
  assert.equal(problemsOf({ "tests/other/package-lock.json": "" }).length, 1);
});
