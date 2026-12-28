// An error in the log (RFC 30 rules 11 and 12, S-057.4).
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { type DataErrorCode, PluginError } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { openDatabase } from "@unpublished/database";
import { makeLog, type Output } from "../../src/observe/log.ts";
import { errorShower, saidInWords } from "../../src/observe/observe.ts";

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
  ...{ name: folder, key: "x", folder, code: { key: "x" }, entries: [] },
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
  assert.deepEqual(show(errorAt([], word, { code: "request.body_used" })), { code: "request.body_used", ...unknown });
  assert.deepEqual(show(errorAt([], word, { code: "service.not_offered" })), {
    code: "service.not_offered",
    ...unknown,
  });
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

test("(S) shows the fields of a wrong question, and only counts those with a key that nobody knows, which a caller can have sent", () => {
  const showing = errorShower({
    folder: app,
    plugins,
    holdsSecret: () => false,
    names: new Set(["ticket", "dueOn", "line", "repair"]),
  });
  const known = [
    "sort",
    "where.and[0].field",
    "include.ticket.limit",
    "dueOn",
    "line.repair",
    "sort[1]",
    "where.or[2].value[10]",
    // Of a list that has too many records.
    'include["line.repair"]',
    'include.ticket.include["line.repair"].limit',
  ];
  const unknown = [
    ...[word, `where.${word}`, "ana@example.com", 7],
    // A number is a position only in brackets, behind a list.
    ...["4915112345678", "4111.1111.1111.1111", "192.168.0.12", "include.12345", "12345", "[12345]"],
    ...["ticket[12345]", "where[1]", "sort[4111][1111]", "sort[1]2", "sort[123456]"],
    ...[
      `include["${word}"]`,
      'include["12345"]',
      'include["line.12345"]',
      'include["line.repair"',
      'include["line repair"]',
    ],
  ];
  const fieldsIn = (code: DataErrorCode) =>
    showing(new RaisedDataError(code, word, [...known, ...unknown] as string[]));
  for (const code of ["input.invalid", "data.query_too_large"] as const) {
    const { fields, leftOut } = fieldsIn(code);
    assert.deepEqual([fields, leftOut], [known, unknown.length]);
  }
  // Of any other error, nothing but the code and the places.
  assert.deepEqual(fieldsIn("data.not_found"), { at: "not known" });
  assert.deepEqual(showing(errorAt([], word, { code: "input.invalid", fields: known })), {
    code: "input.invalid",
    at: "not known",
  });
});

for (const mode of ["production", "development"]) {
  test(`S-057.4: no word of an error gets into the entry, in ${mode}`, (t) => {
    const before = process.env.NODE_ENV;
    t.after(() => {
      if (before === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = before;
      }
    });
    process.env.NODE_ENV = mode;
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
}

test("(S) S-057.4 while the database is away, the log says so, or an operator looks for a mistake in the app. It names no address", async () => {
  // Nothing listens at this port of the own computer.
  const place = { host: "127.0.0.1", port: 1, user: word, name: word };
  const thrown = await openDatabase({
    engine: "postgres",
    ...place,
    password: { reveal: () => word },
    max: 1,
    tls: false,
  }).then(
    (database) => database.close(),
    (error: unknown) => error,
  );
  assert.deepEqual(show(thrown), { code: "database.unavailable", ...unknown });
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

test("a stack or message of 50 million characters does not hold up the app", () => {
  const long = "\n".repeat(50_000_000);
  // Without a limit, the search for places in this takes more than a minute.
  const slowLine = `\n    at ${"a (".repeat(1600)}`;
  const slow = slowLine.repeat(50_000_000 / slowLine.length);
  const real = [`${booking}:1:1`];
  const [ends, begins, searched] = [errorAt(real), errorAt(real), errorAt(real)];
  ends.stack += long;
  begins.stack = `${long}${begins.stack}`;
  searched.stack += slow;
  const start = performance.now();
  for (const error of [ends, begins, searched, errorAt(real, long), errorAt(real, `${"a".repeat(1_000_000)}b`)]) {
    assert.deepEqual(show(error), { at: ["actions/booking.ts:1:1"] });
  }
  assert.ok(performance.now() - start < 10_000);
});

test("lines of a message that look like places do not push out the real one", () => {
  const forged = `\n    at run (${join(app, "node_modules/sla/index.js")}:1:1)`.repeat(10);
  const real = [`${booking}:1:1`];
  assert.deepEqual(show(errorAt(real, "a".repeat(20_000) + forged)), { at: ["actions/booking.ts:1:1"] });
  // If the message was changed, nothing tells the two apart. The real one is still there.
  const changed = Object.assign(errorAt(real, word + forged), { message: "other" });
  assert.equal(show(changed).at.at(-1), "actions/booking.ts:1:1");
});

test("reads a file once for an error with its causes", (t) => {
  const reads = t.mock.method(fs, "readFileSync");
  let error = errorAt([`${booking}:1:1`, `${booking}:2:1`]);
  for (let causes = 0; causes < 3; causes += 1) {
    error = errorAt([`${booking}:3:1`, `${booking}:4:1`], word, { cause: error });
  }
  assert.deepEqual(show(error).at, ["actions/booking.ts:3:1", "actions/booking.ts:4:1"]);
  assert.equal(reads.mock.callCount(), 1);
});

test("(S) what an error says is for the developer alone, without a secret, and never a part of the entry", () => {
  const broken = errorAt([], "a line break hides nothing: k3\n y", { cause: errorAt([], "nor here: correct\n horse") });
  const thrown = errorAt([], `cannot reach ${word}`, { cause: errorAt([], "the key is k3y", { cause: broken }) });
  const inMode = (mode: "development" | "production") =>
    errorShower({
      folder: app,
      plugins,
      holdsSecret: (text) => text.includes("k3y") || text.includes("correct horse"),
      mode: { mode, source: "variable" } as never,
    })(thrown);
  const shown = inMode("development");
  assert.equal(
    saidInWords(shown),
    `  The error says: cannot reach ${word}\n${"  Its cause says: The text of the error is left out, because it contains a secret.\n".repeat(3)}`,
  );
  assert.equal(JSON.stringify(shown).includes(word), false);
  assert.equal(saidInWords(inMode("production")), "");
});
