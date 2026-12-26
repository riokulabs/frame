// `env create`, run by the real program (RFC 26 rules 53 to 56). Whether the app starts with it, tests/create.db-test.ts shows.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appWith, plugin } from "./support/app.ts";
import { run, runBeside } from "./support/program.ts";

const args = ["env", "create", "--engine=postgres"];
const ignoring = { ".gitignore": "node_modules/\n.env\n.env.*\n" };
const both = [".env", ".env.tests.json"];
/** What stands there, also behind a link. */
const contentOf = (path: string) => {
  const found = lstatSync(path);
  return found.isDirectory()
    ? readdirSync(path)
    : found.isSymbolicLink()
      ? readlinkSync(path)
      : readFileSync(path, "utf8");
};
const codesOf = ({ stdout }: { readonly stdout: string }) =>
  JSON.parse(stdout).problems.map(({ code, where }: { code: string; where: string[] }) => [code, ...where]);
const writtenIn = (app: string) => both.filter((name) => existsSync(join(app, name)));

test("(S) env create never touches what is there, and writes both files or none", async () => {
  const there: Record<string, (path: string, app: string) => void> = {
    "a file with text": (path) => writeFileSync(path, "MINE=1\n"),
    "an empty file": (path) => writeFileSync(path, ""),
    "a link to a file elsewhere": (path, app) => symlinkSync(join(app, "elsewhere"), path),
    "a link to nothing": (path, app) => symlinkSync(join(app, "nothing"), path),
    "a folder": (path) => mkdirSync(path),
  };
  for (const name of both) {
    for (const [what, make] of Object.entries(there)) {
      const app = await appWith({}, { ...ignoring, elsewhere: "of somebody\n" });
      make(join(app, name), app);
      const before = contentOf(join(app, name));
      const answer = run(app, ...args, "--json");
      assert.deepEqual([answer.status, codesOf(answer)], [1, [["cli.file_exists", name]]], what);
      assert.deepEqual(contentOf(join(app, name)), before, what);
      assert.equal(readFileSync(join(app, "elsewhere"), "utf8"), "of somebody\n");
      const other = both.filter((one) => one !== name).filter((one) => existsSync(join(app, one)));
      assert.deepEqual([other, existsSync(join(app, "nothing"))], [[], false], what);
    }
  }
  // Two at the same moment: one of them writes, and what it wrote is whole.
  const app = await appWith({}, ignoring);
  const answers = await Promise.all([1, 2].map(() => runBeside(app, [...args, "--json"])));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [0, 1]);
  const env = readFileSync(join(app, ".env"), "utf8");
  assert.match(env, /^DATABASE_TESTS_PASSWORD=[\w-]{43}\n$/mu);
  // A role called as in the example can do much more here, so its author decides.
  assert.match(env, /^APP__CORE__SIGN_UP=true\n# .*\n# APP__CORE__SIGN_UP_ROLE=$/mu);
  const [written = assert.fail()] = answers.filter(({ status }) => status === 0);
  assert.deepEqual(JSON.parse(written.stdout).result.undecided, ["APP__CORE__SIGN_UP_ROLE"]);
  assert.equal(JSON.parse(readFileSync(join(app, ".env.tests.json"), "utf8")).length, 1);
  assert.deepEqual(
    both.map((name) => statSync(join(app, name)).mode & 0o777),
    [0o600, 0o600],
  );
  // Nobody may write here.
  const closed = await appWith({}, ignoring);
  chmodSync(closed, 0o500);
  try {
    assert.notEqual(run(closed, ...args).status, 0);
    assert.deepEqual(writtenIn(closed), []);
  } finally {
    chmodSync(closed, 0o700);
  }
});

test("(S) env create writes only where the .gitignore of the app leaves both files out", async () => {
  const usual = ".env\n.env.*\n";
  const [first, second, all] = [[".env"], [".env.*"], [".env", ".env.*"]];
  const cases: readonly (readonly [ignored: string | undefined, missing: readonly string[]])[] = [
    [usual, []],
    [".env*", []],
    ["/.env\r\n/.env.*  \r\n", []],
    [`${usual}!.env.example\n!docs/keep.md\n`, []],
    [`!.env\n!*\n${usual}`, []],
    [undefined, all],
    ["", all],
    ["# .env\n#.env.*\n", all],
    [" .env\n .env.*\n", all],
    [".env\n", second],
    [".env.*\n", first],
    [`${usual}!.env\n`, first],
    [`${usual}!sub/.ENV\n`, first],
    [`${usual}!.env.tests.json\n`, second],
    ...["!*", "!.env*", "!.en?", "![.]env", "!\\.env"].map((line) => [`${usual}${line}\n`, all] as const),
  ];
  for (const [ignored, missing] of cases) {
    const app = await appWith({}, ignored === undefined ? {} : { ".gitignore": ignored });
    const answer = run(app, ...args, "--json");
    const says = JSON.stringify(ignored);
    assert.deepEqual(codesOf(answer), missing.length === 0 ? [] : [["cli.not_ignored", ".gitignore"]], says);
    assert.deepEqual(writtenIn(app), missing.length === 0 ? both : [], says);
    const { fix = "" } = JSON.parse(answer.stdout).problems[0] ?? {};
    assert.deepEqual(
      [...fix.matchAll(/"([^"]+)"/gu)].map(([, line]) => line),
      missing,
      says,
    );
  }
  // Git does not follow a link here.
  const linked = await appWith({}, { "ignored-elsewhere": usual });
  symlinkSync("ignored-elsewhere", join(linked, ".gitignore"));
  assert.deepEqual(codesOf(run(linked, ...args, "--json")), [["cli.not_ignored", ".gitignore"]]);
  assert.deepEqual(writtenIn(linked), []);
});

test("(S) env create shows no value, takes none from outside, runs no code, and names the settings without a value", async () => {
  const text = { type: "string" };
  const marks = 'import { writeFileSync } from "node:fs"; writeFileSync("ran", "");';
  const settings = {
    ...{ type: "object", required: ["apiKey", "given", "sender", "usual"] },
    properties: {
      apiKey: { ...text, secret: true },
      given: text,
      sender: text,
      usual: { ...text, default: "a" },
      other: text,
    },
  };
  const app = await appWith(
    { csat: plugin("csat", marks) },
    {
      ...{ ...ignoring, "access/roles.ts": marks },
      "node_modules/csat/plugin.manifest.json": { format: 1, key: "csat", module: "./index.js", settings },
      "app.config.json": {
        app: "desk",
        plugins: ["csat"],
        settings: { csat: { given: "from the file" }, core: { workspaces: "many" } },
      },
    },
  );
  const outside = {
    ...{ APP__CORE__DATABASE_HOST: "db.outside", APP_KEY: "outside", APP__CORE__ENVIRONMENT: "production" },
    APP__CSAT__API_KEY: "outside",
  };
  const texts: string[] = [];
  const names = ["APP__CORE__CONTROL_DATABASE_NAME", "APP__CSAT__API_KEY", "APP__CSAT__SENDER"];
  const inWords = new RegExp(
    `\\n  ${names[0]}\\n  ${names[1]} \\(a secret\\)\\n  ${names[2]}\\n\\nA secret needs "env:"`,
    "u",
  );
  const asJson = new RegExp(
    `"needed":\\[\\{"name":"${names[0]}","isSecret":false\\},\\{"name":"${names[1]}","isSecret":true\\},`,
    "u",
  );
  for (const [more, says] of [
    [[], inWords],
    [["--json"], asJson],
  ] as const) {
    for (const name of both) {
      rmSync(join(app, name), { force: true });
    }
    const { status, stdout, stderr } = await runBeside(app, [...args, ...more], outside);
    assert.equal(status, 0, stdout);
    const again = await runBeside(app, [...args, ...more], outside);
    assert.equal(again.status, 1);
    const env = readFileSync(join(app, ".env"), "utf8");
    const secrets = env.split("\n").flatMap((line) => /^[^#]\w*(?:KEY|PASSWORD)=(?!env:)(.+)$/u.exec(line)?.[1] ?? []);
    assert.equal(secrets.length, 5);
    const shown = [stdout, stderr, again.stdout, again.stderr].join("\n");
    assert.ok(!secrets.some((secret) => shown.includes(secret)));
    assert.match(stdout, says);
    // With many companies, the app would not start with a role for whoever signs up, so nothing names it.
    assert.doesNotMatch(shown, /APP__CSAT__(?:GIVEN|USUAL|OTHER)|SIGN_UP_ROLE/u);
    // The name stands there as a comment, so the app says that it is missing until somebody writes the value.
    assert.match(env, /^# .* write the value\.\n# APP__CORE__CONTROL_DATABASE_NAME=\n# APP__CSAT__SENDER=$/mu);
    assert.match(env, /^# .*A secret needs "env:".*\n# APP__CSAT__API_KEY=\n$/mu);
    assert.match(env, /^APP__CORE__ENVIRONMENT=development$/mu);
    assert.doesNotMatch(env, /outside|from the file|GIVEN|USUAL|OTHER|SIGN_UP_ROLE/u);
    texts.push(env);
  }
  assert.notEqual(texts[0], texts[1]);
  assert.equal(existsSync(join(app, "ran")), false);
});
