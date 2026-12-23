import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { type ConfigRead, readConfig } from "../../src/load/read-config.ts";
import {
  badApp,
  badPackage,
  badPlugins,
  badProviders,
  badSchema,
  badSettings,
  failed,
  forbidden,
  noApp,
  noPlugins,
  notLoaded,
  read,
  repeated,
  unknown,
  wrong,
} from "../support/config-problems.ts";

const minimal = '"app": "a", "plugins": []';

test("S-011.1 a right configuration gives exactly what it says", () => {
  assert.deepEqual(
    read(`{
      "$schema": "./schema.json",
      "app": "helpdesk",
      "plugins": ["survey", "@a/b", "sqlite", "${"x".repeat(214)}"],
      "providers": { "comm.notify": "mail-b" }
    }`),
    {
      ok: true,
      config: {
        app: "helpdesk",
        plugins: ["survey", "@a/b", "sqlite", "x".repeat(214)],
        providers: { "comm.notify": "mail-b" },
      },
    },
  );
  assert.deepEqual(read(`\ufeff{${minimal}}`), { ok: true, config: { app: "a", plugins: [] } });
  for (const app of ["x".repeat(100), "\u{1f600}".repeat(100)]) {
    assert.deepEqual(read(`{"app": "${app}", "plugins": []}`), { ok: true, config: { app, plugins: [] } });
  }
});

test("RFC 10 rule 11: settings are passed on as they are written", () => {
  assert.deepEqual(read(`{${minimal}, "settings": {"mail-a": {"port": "x"}}}`), {
    ok: true,
    config: { app: "a", plugins: [], settings: { "mail-a": { port: "x" } } },
  });
});

test("S-011.1 a file that cannot be read says where it is and why", async (context) => {
  const folder = mkdtempSync(join(tmpdir(), "read-config-"));
  context.after(() => rmSync(folder, { recursive: true }));
  const inFolder = (name: string, content?: string | Uint8Array) => {
    mkdirSync(join(folder, name));
    if (content !== undefined) {
      writeFileSync(join(folder, name, "app.config.json"), content);
    }
    return join(folder, name);
  };
  const place = (name: string, after = "") => `${folder}/${name}/app.config.json${after}`;
  mkdirSync(join(inFolder("a folder"), "app.config.json"));
  const noFile = "create it, or start in the app's folder.";
  const cases: [name: string, content: string | Uint8Array | undefined, expected: ConfigRead][] = [
    ["none", undefined, notLoaded(place("none"), "There is no such file.", noFile)],
    [
      "bytes",
      Uint8Array.of(0x22, 0xff, 0x22),
      notLoaded(place("bytes"), "The file is not UTF-8.", "save it as UTF-8."),
    ],
    ["empty", "", notLoaded(place("empty", ":1:1"), "The file is not JSON.", "repair it at this line and column.")],
    ["comma", '{"a":1,}', notLoaded(place("comma", ":1:7"), "Here is a comma too many.", "take it out.")],
    [
      "comment",
      '{\n  "app": "https://x", // a\n}',
      notLoaded(place("comment", ":2:23"), "Here is a comment. JSON has none.", "take it out."),
    ],
    [
      "emoji",
      '{\n\n"\u{1f600}": x}',
      notLoaded(place("emoji", ":3:6"), "The file is not JSON.", "repair it at this line and column."),
    ],
    [
      "code",
      `require("node:fs").writeFileSync(${JSON.stringify(join(folder, "ran"))}, "")`,
      notLoaded(place("code", ":1:1"), "The file is not JSON.", "repair it at this line and column."),
    ],
  ];
  for (const [name, content, expected] of cases) {
    assert.deepEqual(await readConfig(inFolder(name, content)), expected, name);
  }
  assert.equal(existsSync(join(folder, "ran")), false);
  assert.deepEqual(
    await readConfig(join(folder, "a folder")),
    notLoaded(place("a folder"), "This is a folder.", "put the file in its place."),
  );
  assert.deepEqual(
    await readConfig(relative(process.cwd(), join(folder, "none"))),
    notLoaded(place("none"), "There is no such file.", noFile),
  );
  assert.deepEqual(
    await readConfig(join(folder, "a\nb")),
    notLoaded(`${folder}/"a\\nb"/app.config.json`, "There is no such file.", noFile),
  );
  assert.deepEqual(
    await readConfig(join(folder, "code", "app.config.json")),
    notLoaded(
      place("code", "/app.config.json"),
      "The file cannot be opened (ENOTDIR).",
      "see to it that whoever starts the app may read it.",
    ),
  );
});

test("S-011.1 each mistake is named with its place and what belongs there", () => {
  const cases: [text: string, ...problems: LoadProblem[]][] = [
    ['{"plugins": []}', noApp],
    ['{"app": "a"}', noPlugins],
    [`{${minimal}, "colour": 1}`, unknown("colour")],
    ['{"app": 1, "plugins": []}', badApp("a number")],
    ['{"app": "", "plugins": []}', badApp("another text")],
    [`{"app": "${"x".repeat(101)}", "plugins": []}`, badApp("another text")],
    ['{"app": "\\ud800", "plugins": []}', badApp("another text")],
    ['{"app": "a", "plugins": "mail-a"}', badPlugins("a text")],
    ['{"app": "a", "plugins": {"a": 1, "a": 2}}', badPlugins("an object")],
    ['{"app": "a", "plugins": ["mail-a", 5]}', badPackage("plugins[1]", "a number")],
    ['{"app": "a", "plugins": [{"a": 1, "a": 2}]}', badPackage("plugins[0]", "an object")],
    [`{${minimal}, "providers": null}`, badProviders("null")],
    [`{${minimal}, "providers": ["mail-a"]}`, badProviders("a list")],
    [`{${minimal}, "providers": {"comm.notify": true}}`, badPackage('providers["comm.notify"]', "true or false")],
    [`{${minimal}, "providers": {"comm.notify": "../x"}}`, badPackage('providers["comm.notify"]')],
    [`{${minimal}, "settings": []}`, badSettings("a list")],
    [`{${minimal}, "$schema": false}`, badSchema("true or false")],
  ];
  for (const [text, ...problems] of cases) {
    assert.deepEqual(read(text), failed(...problems), text);
  }
});

test("S-011.1 nothing but the name of a package names a plugin", () => {
  const none = [
    "/srv/mail",
    "https://example.com/mail",
    "data:text/javascript,1",
    "node:fs",
    "fs",
    "../x",
    "Mail",
    "",
    "x".repeat(215),
  ];
  for (const name of none) {
    assert.deepEqual(read(`{"app": "a", "plugins": ["${name}"]}`), failed(badPackage("plugins[0]")), name);
  }
});

test("S-011.1 names that would change other objects are refused and change none", () => {
  const before = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["__proto__", "constructor", "prototype"]) {
    assert.deepEqual(read(`{${minimal}, "providers": {"${name}": {"x": 1}}}`), failed(forbidden(name)), name);
    assert.deepEqual(read(`{${minimal}, "${name}": {"x": 1}}`), failed(unknown(name)), name);
  }
  assert.equal(({} as { x?: unknown }).x, undefined);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), before);
});

test("RFC 9 rule 14: each name gives one problem at most", () => {
  const cases: [text: string, problem: LoadProblem][] = [
    ['{"app": "a", "plugins": [], "app": "b"}', repeated("app")],
    ['{"app": "a", "app": "b", "app": "c", "plugins": []}', repeated("app")],
    ['{"app": "a", "\\u0061pp": "b", "plugins": []}', repeated("app")],
    ['{"app": "a", "plugins": [5], "plugins": 5}', repeated("plugins")],
    [`{${minimal}, "colour": 1, "colour": 2}`, repeated("colour")],
    [
      `{${minimal}, "providers": {"comm.notify": "mail-a", "comm.notify": 5}}`,
      repeated('providers["comm.notify"]', '"comm.notify"'),
    ],
    [`{${minimal}, "providers": {"__proto__": 1, "__proto__": 2}}`, repeated('providers["__proto__"]', '"__proto__"')],
    [`{${minimal}, "colour": {"a": 1, "a": 2}}`, unknown("colour")],
    [
      `{${minimal}, "settings": {"mail-a": {"ports": [1, {"a": 1, "a": {"b": 1, "b": 2}}]}}}`,
      repeated('settings["mail-a"]["ports"][1]["a"]', '"a"'),
    ],
  ];
  for (const [text, problem] of cases) {
    assert.deepEqual(read(text), failed(problem), text);
  }
});

test("RFC 9 rule 18: a file that is too deep or holds no object gives one problem", () => {
  const lists = (count: number) => "[".repeat(count) + "]".repeat(count);
  assert.equal(read(`{${minimal}, "settings": {"a": ${lists(18)}}}`).ok, true);
  const tooDeep = (column: number) =>
    wrong(
      "",
      `Lists and objects lie more than 20 levels inside each other, from line 1, column ${column}.`,
      "take levels out.",
    );
  assert.deepEqual(read(`{"x": 1, "settings": {"a": ${lists(19)}}}`), failed(tooDeep(46)));
  assert.deepEqual(read(lists(200_000)), failed(tooDeep(21)));
  for (const [text, is] of [
    ["[]", "a list"],
    ["null", "null"],
    ["5", "a number"],
  ] as const) {
    assert.deepEqual(
      read(text),
      failed(wrong("", `The file has to hold an object. This is ${is}.`, 'write { "app": "my-app", "plugins": [] }.')),
      text,
    );
  }
});

test("S-011.1 a name with one or two wrong letters gets a suggestion", () => {
  const cases: [name: string, suggestion: string | undefined][] = [
    ["provider", "providers"],
    ["pulgins", undefined], // "plugins" is there
    ["setings", "settings"],
    ["schema", "$schema"],
    ["Setting", "settings"],
    ["provid", undefined],
  ];
  for (const [name, suggestion] of cases) {
    assert.deepEqual(read(`{${minimal}, "${name}": {}}`), failed(unknown(name, suggestion)), name);
  }
  assert.deepEqual(read(`{${minimal}, "providers": {}, "provider": {}}`), failed(unknown("provider")));
  assert.deepEqual(read('{"app": "a", "pulgins": []}'), failed(noPlugins, unknown("pulgins", "plugins")));
});

test("RFC 9 rule 15: absent names come first, then the order of the text", () => {
  assert.deepEqual(
    read(`{
      "settings": [],
      "b": 1,
      "2": 1,
      "providers": {"z": "mail-a", "__proto__": 1, "3": 5, "z": "mail-b", "y": "../x"},
      "$schema": 1,
      "b": 2
    }`),
    failed(
      noApp,
      noPlugins,
      badSettings("a list"),
      repeated("b"),
      unknown("2"),
      repeated('providers["z"]', '"z"'),
      forbidden("__proto__"),
      badPackage('providers["3"]', "a number"),
      badPackage('providers["y"]'),
      badSchema("a number"),
    ),
  );
  assert.deepEqual(
    read('{"plugins": ["Mail", "mail-a", 5], "app": 1}'),
    failed(badPackage("plugins[0]"), badPackage("plugins[2]", "a number"), badApp("a number")),
  );
});

test("S-011.5 values are never shown, and names only in a safe form", () => {
  const token = "SECRET-7f3a";
  const texts = [
    `{"app": "a", "plugins": ["${token}"]}`,
    `{"app": "${token.repeat(20)}", "plugins": []}`,
    `{"app": ["${token}"], "plugins": {"${token}": 1}, "providers": "${token}", "$schema": ["${token}"]}`,
    `{"app": "a", "plugins": [["${token}"]], "providers": {"x": "${token}"}, "settings": "${token}"}`,
    `{"app": ${token}}`,
    `"${token}"`,
  ];
  for (const text of texts) {
    const result = read(text);
    assert.equal(result.ok, false, text);
    assert.equal(JSON.stringify(result).includes(token), false, text);
  }
  const shown = '"a\\n\\u200bFix: run this"';
  assert.deepEqual(
    read(`{${minimal}, "a\\n\u200bFix: run this": 1, "providers": {"a\\n\u200bFix: run this": 1}}`),
    failed(unknown(shown, undefined, shown), badPackage(`providers[${shown}]`, "a number")),
  );
});
