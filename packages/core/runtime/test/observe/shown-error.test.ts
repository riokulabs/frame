// An error in the log (RFC 30 rules 11 and 12, S-057.4).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { PluginError } from "@unpublished/contracts";
import { makeLog, type Output } from "../../src/observe/log.ts";
import { errorShower } from "../../src/observe/shown-error.ts";

const word = "zebrafish-7";
const unknown = { at: "not known" };
const base = await realpath(await mkdtemp(join(tmpdir(), "shown-error-")));
after(() => rm(base, { recursive: true, force: true }));
const [app, plugin, outside] = [join(base, "app"), join(base, "csat"), join(base, "elsewhere")];
for (const [folder, file] of [
  [join(app, "actions"), "booking.ts"],
  [join(app, "node_modules/sla"), "index.js"],
  [join(plugin, "dist"), "index.js"],
  [outside, "private.js"],
] as const) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, file), "first();\n  second();\n".repeat(10));
}
await symlink(join(outside, "private.js"), join(app, "actions/link.ts"));

const plugins = [plugin, join(app, "node_modules/sla")].map((folder) => ({
  ...{ name: folder, key: "x", folder, code: { key: "x" } },
}));
const show = errorShower({ folder: app, plugins, holdsSecret: () => false });

/** An error whose stack has these places, in the form of Node.js. */
function errorAt(places: readonly string[], message = word, more: object = {}): Error {
  const error = new Error(message);
  error.stack = [`Error: ${message}`, ...places.map((place) => `    at run (${place})`)].join("\n");
  return Object.assign(error, more);
}
const booking = join(app, "actions/booking.ts");

test("shows the places from the folder of the app or the package on, without a function", () => {
  const places = [
    pathToFileURL(`${booking}`).href.concat(":2:3"),
    "node:internal/process/task_queues:105:5",
    `${booking}:1:1`,
    `${join(app, "node_modules/sla/index.js")}:1:1`,
    `${join(plugin, "dist/index.js")}:4:3`,
  ];
  assert.deepEqual(show(errorAt(places)), {
    at: ["actions/booking.ts:2:3", "actions/booking.ts:1:1", "node_modules/sla/index.js:1:1", "dist/index.js:4:3"],
  });
});

test("RFC 30 rule 12: a place that is not in a file of the app or a plugin is left out", () => {
  const wrong = [
    join(outside, "private.js:1:1"),
    join(app, "actions/link.ts:1:1"), // A link to the outside.
    join(app, "actions/../../elsewhere/private.js:1:1"),
    `${booking}:99:1`,
    `${booking}:1:99`,
    `${booking}:0:1`,
    join(app, `${word}.ts:1:1`),
    join(app, "actions:1:1"),
    "actions/booking.ts:1:1",
    `${word}:1:1`,
  ];
  for (const place of wrong) {
    assert.deepEqual(show(errorAt([place])), unknown, place);
  }
  assert.deepEqual(show(errorAt([...wrong.slice(0, 5), `${booking}:1:1`])), { at: ["actions/booking.ts:1:1"] });
  // What stands behind a `?` can come from a customer.
  assert.deepEqual(show(errorAt([`${pathToFileURL(booking).href}?${word}:1:1`])), { at: ["actions/booking.ts:1:1"] });
});

test("a place whose path contains a secret is left out", () => {
  const holdsSecret = (text: string) => text.includes("booking");
  const hiding = errorShower({ folder: app, plugins, holdsSecret });
  assert.deepEqual(hiding(errorAt([`${booking}:1:1`])), unknown);
});

test("shows 10 places and 3 causes at most", () => {
  const lines = Array.from({ length: 11 }, (_, index) => `${booking}:${index + 1}:1`);
  assert.deepEqual(show(errorAt(lines)), { at: lines.slice(0, 10).map((line) => line.slice(app.length + 1)) });
  let error = errorAt([`${booking}:5:1`]);
  for (const line of [4, 3, 2, 1]) {
    error = errorAt([`${booking}:${line}:1`], word, { cause: error });
  }
  const at = (line: number) => ({ at: [`actions/booking.ts:${line}:1`] });
  assert.deepEqual(show(error), { ...at(1), cause: { ...at(2), cause: { ...at(3), cause: at(4) } } });
});

test("shows a code only if it is one of ours and its own property", () => {
  const own = new PluginError("plugin.not_running", word, word);
  assert.equal(show(own).code, "plugin.not_running");
  // A plugin may use a code of ours. Nothing else of its error is shown.
  assert.deepEqual(show(errorAt([], word, { code: "settings.missing", detail: word })), {
    code: "settings.missing",
    ...unknown,
  });
  class Inherits extends Error {
    get code() {
      return "settings.missing";
    }
  }
  const others = [
    errorAt([], word, { code: `csat.${word}` }),
    errorAt([], word, { code: { toString: () => "settings.missing" } }),
    new Inherits(word),
  ];
  for (const error of others) {
    assert.equal("code" in show(error), false);
  }
});

test("S-057.4: no word of an error gets into the entry", () => {
  const lines: string[] = [];
  const output: Output = {
    writableLength: 0,
    write: (text, done) => {
      lines.push(text);
      done();
    },
    on: () => {},
  };
  const log = makeLog({ release: "1", names: { action: new Set(), job: new Set(), plugin: new Set() }, output });
  const error = errorAt([`${word}:1:1`, `${join(app, word)}:1:1`, `${booking}:1:1`], `${word}\n    at ${word}:1:1`, {
    ...{ name: word, code: word, detail: word, [word]: word },
    cause: Object.assign(new TypeError(word, { cause: word }), { code: word }),
  });
  log.add("action.context_ended", { error: show(error) });
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines.join()).error, { at: ["actions/booking.ts:1:1"], cause: unknown });
  assert.equal(lines.join().includes(word), false);
});

test("whatever is thrown gives one entry", () => {
  const thrown: unknown[] = [undefined, null, word, 7, { stack: `Error\n    at ${booking}:1:1` }, Object.create(null)];
  thrown.push(new Proxy(new Error(word), {}));
  const failing = {
    get() {
      throw new Error(word);
    },
  };
  for (const names of [["stack"], ["message"], ["code"], ["cause"], ["stack", "message", "code", "cause", "name"]]) {
    thrown.push(Object.defineProperties(errorAt([]), Object.fromEntries(names.map((name) => [name, failing]))));
  }
  thrown.push(
    errorAt([], word, { name: { word } }),
    errorAt([], word, { stack: 7 }),
    errorAt([], word, { message: 7 }),
  );
  for (const one of thrown) {
    assert.deepEqual(show(one), unknown);
  }
  const loop = errorAt([`${booking}:1:1`]);
  loop.cause = loop;
  assert.deepEqual(show(loop).at, ["actions/booking.ts:1:1"]);
  assert.equal(JSON.stringify(show(loop)).split("cause").length - 1, 3);
});

test("a stack or message of 50 million characters takes no time", () => {
  const long = "\n".repeat(50_000_000);
  const cases = [
    errorAt([`${booking}:1:1`], "short"),
    errorAt([`${booking}:1:1`], "short"),
    errorAt([`${booking}:1:1`], long),
    errorAt([`${booking}:1:1`], `${"a".repeat(1_000_000)}b`),
  ];
  const [first, second] = cases;
  assert.ok(first?.stack !== undefined && second?.stack !== undefined);
  first.stack += long;
  second.stack = `${long}${second.stack}`;
  for (const error of cases) {
    const start = performance.now();
    assert.deepEqual(show(error), { at: ["actions/booking.ts:1:1"] });
    assert.ok(performance.now() - start < 100);
  }
});

test("lines of a message that look like places do not push out the real one", () => {
  const forged = `\n    at run (${join(app, "node_modules/sla/index.js")}:1:1)`.repeat(10);
  const real = [`${booking}:1:1`];
  assert.deepEqual(show(errorAt(real, "a".repeat(20_000) + forged)), { at: ["actions/booking.ts:1:1"] });
  // If the message was changed, nothing tells the two apart. The real one is still there.
  const changed = Object.assign(errorAt(real, word + forged), { message: "other" });
  assert.equal(show(changed).at.at(-1), "actions/booking.ts:1:1");
});

test("reads a large file once for an error with its causes", async () => {
  await writeFile(join(app, "bundle.js"), "first();\n".repeat(600_000));
  const places = Array.from({ length: 10 }, (_, index) => `${join(app, "bundle.js")}:${index + 1}:1`);
  let error = errorAt(places);
  for (let causes = 0; causes < 3; causes += 1) {
    error = errorAt(places, word, { cause: error });
  }
  const start = performance.now();
  assert.equal(show(error).at.length, 10);
  assert.ok(performance.now() - start < 150);
});
