import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { findPromises } from "../../src/promises/promises.ts";
import { root } from "./example.ts";

const ran = join(root, "ran");
/** The files of a package. Its code would say that it ran. */
const packageOf = (name: string | undefined, rest: { capability?: string; raw?: string; lists?: object } = {}) => {
  const { capability, raw, lists } = rest;
  const declares = { format: 1, capability, operations: { send: "1.0.0" }, promises: { a: "1.0.0" }, module: "./p.js" };
  const content = raw ?? (capability === undefined ? undefined : JSON.stringify(declares));
  const code = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\n`;
  return {
    "package.json": JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./p.js", ...lists }),
    "p.js": code,
    ...(content === undefined ? {} : { "capability.manifest.json": content }),
  };
};
type Files = Record<string, string>;
/** A folder with its own files, and those of the packages at their paths. */
function folderWith(own: Files, packages: Record<string, Files> = {}): string {
  const folder = mkdtempSync(join(root, "app-"));
  for (const [path, files] of Object.entries({ ".": own, ...packages })) {
    for (const [file, content] of Object.entries(files)) {
      const target = join(folder, path, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  return folder;
}

const wanted = { capability: "comm.notify", provider: "mail" };
const notify = packageOf("notify", wanted);
const mail = packageOf("mail");
const broken = packageOf("odd", { raw: "{" });
const appWith = (...names: string[]) =>
  packageOf("shop", { lists: { dependencies: Object.fromEntries(names.map((name) => [name, "*"])) } });
const declaredBy = (name: string, passedOver: string[] = []) => ({
  ok: true,
  passedOver,
  declared: {
    ...{ package: name, version: "1.0.0", capability: "comm.notify", module: "./p.js" },
    operations: [{ name: "send", since: "1.0.0" }],
    promises: [{ name: "a", since: "1.0.0" }],
  },
});
const nobody = (...passedOver: string[]) => ({ ok: true, passedOver });

test("S-010.1 finds the package in each list of the folder, and the folder's own", async () => {
  for (const list of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const own = packageOf("shop", { lists: { [list]: { notify: "*" } } });
    const folder = folderWith(own, { "node_modules/notify": notify });
    assert.deepEqual(await findPromises({ ...wanted, folder }), declaredBy("notify"), list);
  }
  const lists = { dependencies: { notify: "*" }, devDependencies: { notify: "*" } };
  const twice = folderWith(packageOf("shop", { lists }), { "node_modules/notify": notify });
  assert.deepEqual(await findPromises({ ...wanted, folder: twice }), declaredBy("notify"));
  const own = folderWith(packageOf("shop", { capability: "comm.notify" }));
  assert.deepEqual(await findPromises({ ...wanted, folder: own }), declaredBy("shop"));
});

test("RFC 12 rules 9 to 11: what does not count, unless it is named", async () => {
  const isListed = { "node_modules/mail": packageOf("mail", wanted) };
  const isBelow = { "node_modules/mail": mail, "node_modules/mail/node_modules/notify": notify };
  const isNotListed = { "node_modules/mail": mail, "node_modules/notify": notify };
  const isProvider = packageOf("mail", wanted);
  const cases: [what: string, folder: string, name: string, whenNamed: object][] = [
    ["the provider's own promises", folderWith(appWith("mail"), isListed), "mail", declaredBy("mail")],
    ["the folder, when it is the provider", folderWith(isProvider), "mail", declaredBy("mail")],
    ["a package that no list names", folderWith(appWith("mail"), isNotListed), "notify", declaredBy("notify")],
    ["a copy below the provider", folderWith(appWith("mail", "notify"), isBelow), "notify", nobody()],
    ["a package that is not there", folderWith(appWith("gone")), "gone", nobody()],
    [
      "another capability",
      folderWith(appWith("fax"), { "node_modules/fax": packageOf("fax", { capability: "comm.fax" }) }),
      "fax",
      nobody(),
    ],
    ["a name that no package can have", folderWith(appWith("../notify"), { notify }), "../notify", nobody()],
  ];
  for (const [what, folder, name, whenNamed] of cases) {
    assert.deepEqual(await findPromises({ ...wanted, folder }), nobody(), what);
    assert.deepEqual(await findPromises({ ...wanted, folder, declaredBy: name }), whenNamed, `${what}, named`);
  }
});

test("RFC 12 rule 10: the folder's own name means the folder, also when a package has that name", async () => {
  // With `exports`, Node.js would find the folder by its name anyway.
  const lists = { dependencies: { shop: "*" }, exports: undefined };
  const other = { "node_modules/shop": packageOf("shop", { capability: "comm.notify" }) };
  const folder = folderWith(packageOf("shop", { lists }), other);
  assert.deepEqual(await findPromises({ ...wanted, folder }), nobody());
  assert.deepEqual(await findPromises({ ...wanted, folder, declaredBy: "shop" }), nobody());
});

test("RFC 12 rule 12: of several packages, one has to be named", async () => {
  const folder = folderWith(appWith("notify", "@x/alerts", "odd"), {
    "node_modules/notify": notify,
    "node_modules/@x/alerts": packageOf("@x/alerts", { raw: '{ "capability": "comm.notify" }' }),
    "node_modules/odd": broken,
  });
  assert.deepEqual(await findPromises({ ...wanted, folder }), {
    ok: false,
    passedOver: ["odd"],
    problems: [
      {
        code: "contract.invalid_promises",
        plugins: ["@x/alerts", "notify"],
        message: "Several packages declare comm.notify: @x/alerts, notify.",
        where: ["@x/alerts: capability.manifest.json", "notify: capability.manifest.json"],
        fix: "name the one that counts for this run.",
      },
    ],
  });
  assert.deepEqual(await findPromises({ ...wanted, folder, declaredBy: "notify" }), declaredBy("notify"));
});

test("RFC 12 rule 9: a file in which the capability cannot be read", async () => {
  const folder = folderWith(appWith("zoo", "notify", "odd"), {
    "node_modules/notify": notify,
    "node_modules/zoo": packageOf("zoo", { raw: "[]" }),
    "node_modules/odd": broken,
  });
  assert.deepEqual(await findPromises({ ...wanted, folder }), declaredBy("notify", ["odd", "zoo"]));
  assert.deepEqual(await findPromises({ ...wanted, folder, declaredBy: "odd" }), {
    ok: false,
    passedOver: [],
    problems: [
      {
        code: "contract.invalid_promises",
        plugins: ["odd"],
        message: "In the promises of odd, line 1, column 2 is not JSON.",
        where: ["odd: capability.manifest.json"],
        fix: "tell the author of odd: repair the file there.",
      },
    ],
  });
});

test("RFC 12 rule 9: a mistake in the only package that declares it is named", async () => {
  const raw = '{ "format": 1, "capability": "comm.notify" }';
  const folder = folderWith(appWith("notify"), { "node_modules/notify": packageOf("notify", { raw }) });
  const found = await findPromises({ ...wanted, folder });
  assert.ok(!found.ok);
  assert.deepEqual(
    found.problems.map(({ message }) => message),
    ['The promises of notify have no "operations".'],
  );
});

test("a folder whose package.json has a wrong form has no lists", async () => {
  // From a folder whose package.json holds no object, Node.js finds no package at all.
  const cases: [content: string, whenNamed: object][] = [
    ["{", nobody()],
    ["null", nobody()],
    ['{ "dependencies": ["notify"], "devDependencies": null }', declaredBy("notify")],
  ];
  for (const [content, whenNamed] of cases) {
    const folder = folderWith({ "package.json": content }, { "node_modules/notify": notify });
    assert.deepEqual(await findPromises({ ...wanted, folder }), nobody());
    assert.deepEqual(await findPromises({ ...wanted, folder, declaredBy: "notify" }), whenNamed, content);
  }
});

test("S-010.1 no code runs while the promises are looked for", () => assert.ok(!existsSync(ran)));
