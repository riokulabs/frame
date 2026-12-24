import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { foldersAbove, nearestApp, type Part, whoseIs } from "../src/nearest.ts";
import { folderWith, run, runAsking } from "./support/program.ts";

const config = { app: "helpdesk", plugins: [] };
const lock = "plugins.lock.json";
const locked = { status: 0, stdout: "The app is locked. Commit plugins.lock.json.\n", stderr: "" };

test("RFC 26 rule 3: the app is the nearest folder with an app.config.json, from the present one upwards", (t) => {
  const outer = folderWith(t, { "app.config.json": config, "inner/app.config.json": config });
  const below = join(outer, "inner/actions/tickets");
  mkdirSync(below, { recursive: true });
  assert.deepEqual(run(below, "resolve"), locked);
  assert.deepEqual([existsSync(join(outer, "inner", lock)), existsSync(join(outer, lock))], [true, false]);
});

test("RFC 26 rule 3: --app names another folder, from the present one on", (t) => {
  const outer = folderWith(t, { "app.config.json": config, "other/app.config.json": config, "empty/a.json": {} });
  assert.deepEqual(run(outer, "resolve", "--app", "other"), locked);
  assert.deepEqual([existsSync(join(outer, "other", lock)), existsSync(join(outer, lock))], [true, false]);
  const { status, stdout } = run(outer, "resolve", "--app", "empty", "--json");
  const { problems } = JSON.parse(stdout);
  assert.deepEqual([status, problems.map(({ code }: { code: string }) => code)], [1, ["app.config_not_loaded"]]);
});

test("RFC 26 rule 3: (S) without an app from here upwards no command runs", async (t) => {
  const empty = folderWith(t, {});
  const fix = 'go into the folder of the app, or name it with "--app".';
  const stdout = `error cli.no_app\n  There is no app in ${empty}, nor in a folder above it.\n  Fix: ${fix}\n`;
  assert.deepEqual(run(empty, "resolve"), { status: 2, stdout, stderr: "" });
  assert.deepEqual(runAsking(empty, "greet", "--name", "Ana"), { status: 2, stdout, stderr: "" });
  // One that comes after the search is not loaded: there is no folder to load it from.
  const found = await nearestApp(empty);
  writeFileSync(join(empty, "app.config.json"), JSON.stringify(config));
  assert.deepEqual([found.ok, "folder" in found], [false, false]);
  assert.equal(existsSync(join(empty, lock)), false);
});

const text =
  "This app, its folder or a folder above it belongs to another user of this computer, or to root and others can write there.";
const fix = 'look whose it is. If you trust it, name the folder with "--app".';

test("RFC 26 rule 3: (S) a link to a file of root that everybody can write is not read", {
  skip: process.getuid?.() === 0,
}, (t) => {
  const app = folderWith(t, {});
  symlinkSync("/dev/null", join(app, "app.config.json"));
  const stdout = `error cli.foreign_folder\n  ${text}\n  Where: ${join(app, "app.config.json")}\n  Fix: ${fix}\n`;
  assert.deepEqual(run(app, "resolve"), { status: 2, stdout, stderr: "" });
});

test("RFC 26 rule 3: (S) the app of another user is refused, also for root", async (t) => {
  const app = folderWith(t, { "app.config.json": config });
  const own = process.getuid?.() ?? 0;
  assert.deepEqual(await nearestApp(app, own), { ok: true, folder: app });
  for (const user of [0, own + 1].filter((user) => user !== own)) {
    const found = await nearestApp(app, user);
    assert.equal(found.ok ? undefined : found.problem.code, "cli.foreign_folder");
  }
});

test("RFC 26 rule 3: (S) a folder above may belong to root, but to no other user, who could exchange the app", () => {
  const [ana, ben, root] = [1000, 1001, 0];
  const own = [{ owner: ana, isOpen: true }];
  assert.equal(whoseIs(ana, own, [ana, root]), "ours");
  assert.equal(whoseIs(ana, own, [ana, ben, root]), "foreign");
  assert.equal(whoseIs(ana, own, [undefined, root]), "unknown");
});

test("RFC 26 rule 3: (S) the app may belong to root where nobody else can write, as in an image", () => {
  const [ana, ben, root] = [1000, 1001, 0];
  const [closed, open] = [
    { owner: root, isOpen: false },
    { owner: root, isOpen: true },
  ];
  const [ours, foreign] = [ana, ben].map((owner) => ({ owner, isOpen: false })) as [Part, Part];
  const nobody = { owner: undefined, isOpen: false };
  // Of each: the file, and its folder.
  for (const [file, folder, whose] of [
    [closed, closed, "ours"],
    [ours, closed, "ours"],
    [closed, ours, "ours"],
    [closed, open, "foreign"],
    [ours, open, "foreign"],
    [open, closed, "foreign"],
    [closed, foreign, "foreign"],
    [foreign, closed, "foreign"],
    [nobody, ours, "unknown"],
    [nobody, foreign, "foreign"],
  ] as const) {
    assert.equal(whoseIs(ana, [file, folder], [root]), whose, JSON.stringify([file, folder]));
  }
  assert.equal(whoseIs(undefined, [open, open], [root]), "ours"); // On Windows, where every number is 0.
});

test("RFC 26 rule 3: (S) if a link leads to the file, the folders that hold it count too", () => {
  assert.deepEqual(foldersAbove("/apps/ana/app", "/apps/ana/app/app.config.json"), ["/apps/ana", "/apps", "/"]);
  assert.deepEqual(foldersAbove("/apps/ana/app", "/srv/ben/app.config.json"), [
    ...["/apps/ana", "/apps", "/"],
    ...["/srv/ben", "/srv"],
  ]);
});

test("RFC 26 rule 3: (S) a dead link is refused, and no app further up is taken for it", (t) => {
  const outer = folderWith(t, { "app.config.json": config, "inner/a.json": {} });
  symlinkSync(join(outer, "gone.json"), join(outer, "inner/app.config.json"));
  const { status, stdout } = run(join(outer, "inner"), "resolve", "--json");
  const { problems } = JSON.parse(stdout);
  assert.deepEqual(
    [status, problems],
    [
      2,
      [
        {
          code: "cli.foreign_folder",
          where: [join(outer, "inner/app.config.json")],
          message: "Nobody can say who owns this app, its folder or a folder above it.",
          fix: 'look whether the file is there, and whether you may read it. If you trust it, name the folder with "--app".',
        },
      ],
    ],
  );
  assert.equal(existsSync(join(outer, lock)), false);
});

test("RFC 26 rule 3: (S) the folder that was looked at is given without links, so that the same one is loaded", async (t) => {
  const outer = folderWith(t, { "real/app.config.json": config, "real/actions/a.json": {} });
  symlinkSync(join(outer, "real"), join(outer, "link"));
  assert.deepEqual(await nearestApp(join(outer, "link/actions")), { ok: true, folder: join(outer, "real") });
});

test("RFC 26 rule 3: (S) a link may lead to a file of root, but not into a folder where everybody can write", {
  skip: process.getuid?.() === 0 || statSync(tmpdir()).uid !== 0,
}, async (t) => {
  const file = join(tmpdir(), `cli-${process.pid}.json`);
  writeFileSync(file, JSON.stringify(config));
  t.after(() => rmSync(file));
  for (const [target, whose] of [
    ["/etc/passwd", undefined],
    [file, "cli.foreign_folder"],
  ] as const) {
    const app = folderWith(t, {});
    symlinkSync(target, join(app, "app.config.json"));
    const found = await nearestApp(app);
    assert.equal(found.ok ? undefined : found.problem.code, whose, target);
  }
});

test("RFC 26 rule 7: a foreign app comes before a missing value", { skip: process.getuid?.() === 0 }, (t) => {
  const app = folderWith(t, {});
  symlinkSync("/dev/null", join(app, "app.config.json"));
  assert.equal(runAsking(app, "greet").status, 2);
});

test("RFC 26 rule 13: without a terminal, a missing value ends with 3 within a second, before the app is read", (t) => {
  const app = folderWith(t, {});
  writeFileSync(join(app, "app.config.json"), "no JSON");
  const started = performance.now();
  assert.deepEqual(runAsking(app, "greet"), {
    status: 3,
    stdout:
      'error cli.missing_value\n  "--name" is missing, and nobody is there who could be asked.\n' +
      '  Where: command line\n  Fix: write "--name=" and the value.\n',
    stderr: "",
  });
  assert.ok(performance.now() - started < 1000);
  assert.deepEqual(runAsking(app, "greet", "--name", "Ana"), { status: 0, stdout: "Hello Ana.\n", stderr: "" });
});

test("RFC 26 rule 2: a command that goes on takes no --json, says so as text, and does not list it", (t) => {
  const app = folderWith(t, { "app.config.json": config });
  const stdout =
    'error cli.unknown_option\n  There is no option "--json" here.\n  Where: command line\n' +
    '  Fix: "fw-dev watch --help" names all options.\n';
  for (const args of [
    ["watch", "--json"],
    ["--json", "watch"],
  ]) {
    assert.deepEqual(runAsking(app, ...args), { status: 2, stdout, stderr: "" });
  }
  assert.doesNotMatch(runAsking(app, "watch", "--help").stdout, /--json/u);
  assert.match(runAsking(app, "greet", "--help").stdout, /--json/u);
  assert.equal(runAsking(app, "watch").status, 0);
});
