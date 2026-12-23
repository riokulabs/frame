import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readPromises } from "../../src/promises/promises.ts";
import { example, inIt, problem, read, root, unreadable, withoutModule } from "./example.ts";

test("RFC 12 rule 5: the file of the module is looked at, and never run", async () => {
  const commonJs = { version: "1.1.0" };
  const files: [module: string, what: string, fix: string, manifest?: object][] = [
    ["./dist/gone.js", "is not there", 'publish it, or correct "module".'],
    ["./dist/link.js", "is a link that leads out of the package", "put the file itself into the package."],
    [
      "./dist/promises.js",
      "is no ES module",
      'write "type": "module" in the package.json, or end the name of the file in .mjs.',
      commonJs,
    ],
    ["./broken/promises.js", "lies below a package.json that cannot be read", "repair that package.json."],
  ];
  for (const [module, what, fix, manifest] of files) {
    const expected = { ...problem([inIt(`the file "${module}" ${what}`), fix]), where: [`@example/notify: ${module}`] };
    assert.deepEqual(await read({ module }, manifest), { ok: false, capability: "comm.notify", problems: [expected] });
  }
});

test("RFC 12 rule 5: TypeScript below node_modules", async () => {
  const folder = join(root, "node_modules/notify");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), '{ "version": "1.1.0", "type": "module" }');
  writeFileSync(join(folder, "promises.ts"), "");
  writeFileSync(join(folder, "capability.manifest.json"), JSON.stringify({ ...example, module: "./promises.ts" }));
  const typescript = 'the file "./promises.ts" is TypeScript, which Node.js does not run below node_modules';
  assert.deepEqual(await readPromises({ name: "@example/notify", folder }), {
    ...{ ok: false, capability: "comm.notify" },
    problems: [{ ...problem([inIt(typescript), "publish JavaScript."]), where: ["@example/notify: ./promises.ts"] }],
  });
});

test("RFC 12 rule 1: only an ordinary file of the package is read, with an end", async () => {
  const folder = join(root, "no-file");
  const file = join(folder, "capability.manifest.json");
  mkdirSync(folder);
  writeFileSync(join(folder, "package.json"), '{ "version": "1.1.0" }');
  writeFileSync(join(root, "private.json"), JSON.stringify(example));
  const cases: [make: () => void, what: string][] = [
    [() => mkdirSync(file), "is no ordinary file"],
    [() => symlinkSync(join(root, "private.json"), file), "cannot be opened (ELOOP)"],
    [() => writeFileSync(file, " ".repeat(1024 * 1024 + 1)), "is larger than 1 MiB"],
  ];
  for (const [make, what] of cases) {
    make();
    assert.deepEqual(
      await readPromises({ name: "@example/notify", folder }),
      unreadable([inIt(`the file ${what}`), "publish it as an ordinary file of at most 1 MiB."]),
    );
    rmSync(file, { recursive: true });
  }
});

test("RFC 12 rule 3: the package.json of the package, when Node.js cannot read it, and with a byte order mark", async () => {
  const noVersion =
    "The package.json of @example/notify has no version that can be read, so nobody can tell since when a promise holds.";
  const below = 'the file "./dist/promises.js" lies below a package.json that cannot be read';
  for (const manifest of ["", "{"]) {
    assert.deepEqual(await read({}, manifest), {
      ...{ ok: false, capability: "comm.notify" },
      problems: [
        problem([noVersion, 'write a version there, such as "1.0.0".']),
        { ...problem([inIt(below), "repair that package.json."]), where: ["@example/notify: ./dist/promises.js"] },
      ],
    });
  }
  const without = await read({ promises: undefined, module: undefined }, '\uFEFF{ "version": "1.1.0" }');
  assert.deepEqual(without, { ok: true, declared: { ...withoutModule, promises: [] } });
});
