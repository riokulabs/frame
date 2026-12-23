import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { findFiles } from "../../src/read/find-files.ts";
import { readSchemaFile } from "../../src/read/read-file.ts";
import { appWith, customer, good, onlyMessage, problemsOf, ticket } from "../support/schema-folders.ts";

/** From the plain form of both, written by hand, with sha256sum. */
const hashOfBoth = "sha256:3e6f54212ef3089217609c876c62890ee4961b2d9cf22f751df422d49a520b48";

test("S-020.1 gives one version of all files, with every value as written", async () => {
  const outcome = await readSchema(
    appWith({ "schema/ticket.json": JSON.stringify(ticket), "schema/sales/customer.json": good, "other.json": "x" }),
  );
  assert.deepEqual(outcome, {
    ok: true,
    version: {
      hash: hashOfBoth,
      files: [
        { file: "schema/sales/customer.json", content: customer },
        { file: "schema/ticket.json", content: ticket },
      ],
    },
  });
});

test("S-020.1 gives a version without files when schema is absent or empty", async () => {
  const empty = appWith({});
  mkdirSync(join(empty, "schema"));
  const hash = "sha256:4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
  for (const app of [appWith({}), empty]) {
    assert.deepEqual(await readSchema(app), { ok: true, version: { hash, files: [] } });
  }
});

/** Writes the same content in another way: the order of keys, spaces and line ends come from `seed`. */
function rewritten(value: unknown, seed: number): string {
  const space = ["", " ", "\n", "\r\n\t"][seed % 4];
  if (Array.isArray(value)) {
    return `[${value.map((entry, index) => space + rewritten(entry, seed + index)).join(",")}${space}]`;
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  const entries = Object.entries(value);
  const turned = [...entries.slice(seed % entries.length), ...entries.slice(0, seed % entries.length)];
  const ordered = seed % 3 === 0 ? turned.reverse() : turned;
  return `{${ordered.map(([key, entry]) => `${space}${JSON.stringify(key)}${space}:${rewritten(entry, seed * 7 + 1)}`).join(",")}${space}}`;
}

const hashIn = async (files: Record<string, string>) => {
  const outcome = await readSchema(appWith(files));
  assert.ok(outcome.ok);
  return outcome.version.hash;
};

test("S-020.1 the hash stays for other names, folders, spaces, line ends and orders of keys", async () => {
  for (let seed = 0; seed < 60; seed++) {
    const files = {
      [`schema/${"abc"[seed % 3]}/${seed}.json`]: rewritten(ticket, seed),
      [`schema/${"cab"[seed % 3]}.json`]: rewritten(customer, seed + 5),
    };
    assert.equal(await hashIn(files), hashOfBoth, JSON.stringify(files));
  }
});

test("S-020.1 the hash changes with one value and with the order of a list", async () => {
  const [first, second] = ticket.fields;
  const others = [
    { ...ticket, plural: "ticketz" },
    { ...ticket, fields: [second, first] },
    { ...ticket, fields: [{ ...first, max: 201 }, second] },
  ];
  const hashes = await Promise.all(
    others.map((other) => hashIn({ "schema/a.json": JSON.stringify(other), "schema/b.json": good })),
  );
  assert.equal(new Set([hashOfBoth, ...hashes]).size, 4);
});

test("S-020.1 a version stays as it is, whoever changes the file or tries to change the version", async () => {
  const app = appWith({ "schema/ticket.json": JSON.stringify(ticket) });
  const outcome = await readSchema(app);
  writeFileSync(join(app, "schema/ticket.json"), good);
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.version.files, [{ file: "schema/ticket.json", content: ticket }]);
  const visit = (value: unknown): void => {
    if (typeof value === "object" && value !== null) {
      assert.ok(Object.isFrozen(value), JSON.stringify(value));
      Object.values(value).forEach(visit);
    }
  };
  visit(outcome.version);
});

test("S-020.1 refuses what is neither a folder nor a JSON file, and reads nothing behind a link", async () => {
  const app = appWith({
    "behind/broken.json": "{",
    "schema/Ticket.JSON": good,
    "schema/ticket.jsn": good,
    "schema/.hidden.jsn": "{",
    "schema/.git/config.json": "{",
    "schema/sales.json/broken.json": "{",
  });
  symlinkSync(join(app, "behind/broken.json"), join(app, "schema/link.json"));
  symlinkSync(join(app, "behind"), join(app, "schema/linked"));
  execFileSync("mkfifo", [join(app, "schema/pipe.json")]);
  const outcome = await readSchema(app);
  assert.deepEqual(problemsOf(outcome), [
    ["schema.unexpected_file", ["schema/Ticket.JSON", undefined]],
    ["schema.unexpected_file", ["schema/link.json", undefined]],
    ["schema.unexpected_file", ["schema/linked", undefined]],
    ["schema.unexpected_file", ["schema/pipe.json", undefined]],
    ["schema.invalid_json", ["schema/sales.json/broken.json", undefined]],
    ["schema.unexpected_file", ["schema/ticket.jsn", undefined]],
  ]);
});

test("S-020.1 refuses schema itself when it is a file or a link", async () => {
  const linked = appWith({ "behind/broken.json": "{" });
  symlinkSync(join(linked, "behind"), join(linked, "schema"));
  for (const app of [linked, appWith({ schema: good })]) {
    assert.deepEqual(problemsOf(await readSchema(app)), [["schema.unexpected_file", ["schema", undefined]]]);
  }
});

test("S-020.2 names a file or folder that cannot be read, and the code of the system", async () => {
  const app = appWith({ "schema/closed.json": good, "schema/shut/a.json": good, "schema/z.json": "{" });
  chmodSync(join(app, "schema/closed.json"), 0);
  chmodSync(join(app, "schema/shut"), 0);
  // No text in UTF-8 has this byte, so Node.js gives a changed name, under which there is no file.
  writeFileSync(Buffer.concat([Buffer.from(join(app, "schema/n")), Buffer.from([0xff]), Buffer.from(".json")]), good);
  const outcome = await readSchema(app);
  chmodSync(join(app, "schema/shut"), 0o700);
  assert.deepEqual(problemsOf(outcome), [
    ["schema.unreadable_file", ["schema/closed.json", undefined]],
    ["schema.unreadable_file", ['schema/"n\\ufffd.json"', undefined]],
    ["schema.unreadable_file", ["schema/shut", undefined]],
    ["schema.invalid_json", ["schema/z.json", undefined]],
  ]);
  assert.match(onlyMessage(outcome) ?? "", /EACCES.*ENOENT.*EACCES/);
});

test("S-020.2 the order of files is that of <, and two runs give the same report", async () => {
  const app = appWith({ "schema/a.json": "{", "schema/a/b.json": "{", "schema/B.json": "{", "schema/a-b.json": "{" });
  const outcome = await readSchema(app);
  const files = ["schema/B.json", "schema/a-b.json", "schema/a.json", "schema/a/b.json"];
  assert.deepEqual(
    problemsOf(outcome),
    files.map((file) => ["schema.invalid_json", [file, undefined]]),
  );
  assert.deepEqual(await readSchema(app), outcome);
  const names = ["b", "a/b", "a", "B"].map((letter) => `schema/${letter}.json`);
  const read = await readSchema(appWith(Object.fromEntries(names.map((name) => [name, good]))));
  assert.deepEqual(read.ok && read.version.files.map(({ file }) => file), names.sort());
});

test("S-020.2 reading changes no file, also when it fails", async () => {
  const app = appWith({
    "schema/a.json": "{",
    "schema/b/c.json": "[]",
    "schema/d.jsn": "",
    "schema/e.json": '{"format":2}',
  });
  const state = () =>
    (readdirSync(app, { recursive: true }) as string[]).sort().map((path) => {
      const { mtimeMs, ctimeMs, mode } = statSync(join(app, path));
      return [path, mtimeMs, ctimeMs, mode, path.includes(".") ? readFileSync(join(app, path), "utf8") : ""];
    });
  const before = state();
  const outcome = await readSchema(app);
  assert.deepEqual(Object.keys(outcome), ["ok", "problems"]);
  assert.deepEqual(state(), before);
});

test("S-020.2 a file that became a link after it was found is not followed", async () => {
  const app = appWith({ "schema/a.json": good, "secret.json": '{"format":"secret"}' });
  const { files } = await findFiles(app);
  assert.deepEqual(files, ["schema/a.json"]);
  rmSync(join(app, "schema/a.json"));
  symlinkSync("../secret.json", join(app, "schema/a.json"));
  const read = await readSchemaFile(app, "schema/a.json");
  assert.deepEqual(problemsOf(read), [["schema.unexpected_file", ["schema/a.json", undefined]]]);
  assert.match(onlyMessage(read) ?? "", /^schema\/a\.json is a link\./);
});
