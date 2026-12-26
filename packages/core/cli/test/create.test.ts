// A new app, made by the real program (RFC 26 rules 42 to 46). Whether it runs, tests/create.db-test.ts shows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { newApp } from "../src/commands/new-app/new-app.ts";
import { placeFor, writeApp } from "../src/commands/new-app/place.ts";
import { checked, folderWith, run } from "./support/program.ts";

const repository = join(import.meta.dirname, "../../../..");
const contentOf = (folder: string) => {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(files.sort().map((path) => [path.slice(folder.length + 1), readFileSync(path, "utf8")]));
};
const names = [
  ...[".env", ".gitignore", "access/roles.ts", "actions/report.ts", "app.config.json", "compose.yaml"],
  ...["database-accounts.sh", "migrations/20261224000000-first.json", "package.json", "schema/ticket.json"],
  "tsconfig.json",
];

function made(t: TestContext, name = "desk", engine = "postgres") {
  const above = folderWith(t, {});
  const answer = run(above, "create", name, `--engine=${engine}`, "--json");
  assert.deepEqual([answer.status, answer.stderr], [0, ""], answer.stdout);
  const app = join(above, name);
  return { above, app, files: contentOf(app), result: JSON.parse(answer.stdout).result };
}
const settingsIn = (text = "") =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => line.split("=")),
  );

test("RFC 26 rule 44: create writes these files, and nothing is left of .creating", (t) => {
  const { files } = made(t);
  assert.deepEqual(Object.keys(files), names);
  assert.deepEqual(JSON.parse(files["app.config.json"] ?? ""), {
    app: "desk",
    plugins: ["@unpublished/edge-rest", "@unpublished/auth-better"],
    providers: { "core.auth": "@unpublished/auth-better" },
  });
  assert.deepEqual(JSON.parse(files["tsconfig.json"] ?? ""), {
    compilerOptions: {
      ...{ module: "nodenext", target: "es2024", types: ["node"], strict: true, noEmit: true },
      allowImportingTsExtensions: true,
    },
    include: ["**/*.ts", ".types/**/*"],
  });
  const { devDependencies, version } = JSON.parse(readFileSync(join(repository, "package.json"), "utf8"));
  const { "@types/node": node, typescript } = devDependencies;
  assert.deepEqual(JSON.parse(files["package.json"] ?? ""), {
    ...{ name: "desk", version: "0.1.0", private: true, type: "module" },
    dependencies: {
      ...{ "@unpublished/auth-better": version, "@unpublished/cli": version },
      ...{ "@unpublished/edge-rest": version, "@unpublished/sdk": version },
    },
    devDependencies: { "@types/node": node, typescript },
  });
});

test("RFC 26 rule 44: the first migration is the one that is planned for the example, and check finds nothing", async (t) => {
  const { app, files } = made(t);
  const first = "migrations/20261224000000-first.json";
  const ofMariadb = newApp(app, "mariadb").find(({ path }) => path === first);
  assert.equal(ofMariadb?.text, files[first], "it is the same for both engines");
  mkdirSync(join(app, "node_modules"));
  symlinkSync(join(repository, "node_modules/@unpublished"), join(app, "node_modules/@unpublished"));
  assert.equal(run(app, "resolve").status, 0);
  const { status, answer } = await checked(app);
  assert.deepEqual([status, answer.result.warnings], [0, []]);
  assert.ok(!answer.result.notChecked.includes("migrations"));
  const plan = JSON.parse(run(app, "migrate", "plan", "--json").stdout);
  assert.deepEqual([plan.ok, plan.result.changes], [true, []]);
  // Planned anew, it is the same to the last letter.
  rmSync(join(app, "migrations"), { recursive: true });
  assert.equal(run(app, "migrate", "plan").status, 0);
  assert.equal(run(app, "migrate", "finish", "--name=first").status, 0);
  const [file = ""] = readdirSync(join(app, "migrations"));
  assert.equal(readFileSync(join(app, "migrations", file), "utf8"), files[first]);
});

test("RFC 26 rule 45: (S) .env has a password for each account and a key, which no other app has", (t) => {
  const [one, other] = [settingsIn(made(t).files[".env"]), settingsIn(made(t).files[".env"])];
  const secrets = ["APP_KEY", "DATABASE_APP_PASSWORD", "DATABASE_MIGRATION_PASSWORD", "DATABASE_ADMIN_PASSWORD"];
  const all = [one, other].flatMap((settings) => secrets.map((name) => settings[name]));
  assert.equal(new Set(all).size, 8);
  for (const secret of all) {
    assert.match(secret, /^[\w-]{43}$/u);
  }
  const { APP__CORE__DATABASE_PORT: port, ...others } = one;
  assert.ok(Number(port) >= 20_000 && Number(port) < 30_000);
  assert.deepEqual(Object.fromEntries(Object.entries(others).filter(([name]) => !secrets.includes(name))), {
    ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__SIGN_UP: "true", APP__CORE__APP_KEY: "env:APP_KEY" },
    ...{ APP__CORE__DATABASE_ENGINE: "postgres", APP__CORE__DATABASE_HOST: "127.0.0.1" },
    ...{ APP__CORE__DATABASE_NAME: "desk_dev", APP__CORE__DATABASE_USER: "app", APP__CORE__DATABASE_TLS: "false" },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:DATABASE_APP_PASSWORD", APP__CORE__DATABASE_MIGRATION_USER: "migrations" },
    APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:DATABASE_MIGRATION_PASSWORD",
  });
});

test("RFC 26 rule 45: (S) only its owner reads .env, git sees neither it nor the cookies, and no other file has a secret", (t) => {
  const { app, files } = made(t);
  assert.equal(statSync(join(app, ".env")).mode & 0o777, 0o600);
  const git = (...args: string[]) => execFileSync("git", ["-C", app, ...args], { encoding: "utf8" });
  git("init", "--quiet");
  writeFileSync(join(app, ".env.cookies"), "");
  const seen = git("status", "--porcelain", "--untracked-files=all");
  assert.deepEqual(
    seen.trimEnd().split("\n"),
    names.filter((name) => name !== ".env").map((name) => `?? ${name}`),
  );
  const secrets = Object.values(settingsIn(files[".env"])).filter((value) => String(value).length === 43);
  const others = Object.entries(files).flatMap(([name, text]) => (name === ".env" ? [] : [text]));
  assert.ok(secrets.length === 4 && !secrets.some((secret) => others.join("").includes(String(secret))));
});

for (const [engine, port, image, version, data, password] of [
  ["postgres", 5432, "postgres", "16", "/var/lib/postgresql/data", "POSTGRES_PASSWORD"],
  ["mariadb", 3306, "mariadb", "11.8", "/var/lib/mysql", "MARIADB_ROOT_PASSWORD"],
] as const) {
  test(`RFC 26 rule 46: (S) compose.yaml for ${engine} is for this computer alone, and hands on no more than it needs`, (t) => {
    const text = made(t, "desk", engine).files["compose.yaml"] ?? "";
    const has = (line: string) => assert.ok(text.includes(`${line}\n`), `${line}\nis not in\n${text}`);
    has(`    image: docker.io/library/${image}:${version}`);
    has(`    ports: ["127.0.0.1:\${APP__CORE__DATABASE_PORT:?It stands in .env}:${port}"]`);
    has(`      - data:${data}`);
    const handedOn = [...text.matchAll(/^ {6}(\w+): (.*)$/gmu)].map(([, name, value]) => [name, value]);
    const from = (name: string) => `\${${name}:?It stands in .env}`;
    assert.deepEqual(
      handedOn.filter(([name = ""]) => name === name.toUpperCase()),
      [
        [password, from("DATABASE_ADMIN_PASSWORD")],
        ...(engine === "mariadb" ? [["MARIADB_ROOT_HOST", "localhost"]] : []),
        ["DATABASE_NAME", from("APP__CORE__DATABASE_NAME")],
        ["DATABASE_APP_PASSWORD", from("DATABASE_APP_PASSWORD")],
        ["DATABASE_MIGRATION_PASSWORD", from("DATABASE_MIGRATION_PASSWORD")],
      ],
    );
    assert.doesNotMatch(text, /env_file|APP_KEY/u);
  });
}

test("RFC 26 rule 46: (S) of the name of the folder, only plain letters get into a file", () => {
  for (const [folder, name] of [
    ["Help Desk", "helpdesk"],
    ["2nd-shop", "app-2nd-shop"],
    ["a\"b: $(x) 'c", "abxc"],
    ["Ünï", "n"],
    ["店", "app-"],
  ] as const) {
    const [one = {}, other = {}] = [1, 2].map(() =>
      Object.fromEntries(newApp(join("/apps", folder), "postgres").map(({ path, text }) => [path, text])),
    );
    const projectOf = (files: Record<string, string>) => /^name: (.*)$/mu.exec(files["compose.yaml"] ?? "")?.[1] ?? "";
    assert.match(projectOf(one), new RegExp(`^${name}-[0-9a-f]{8}$`, "u"));
    assert.notEqual(projectOf(one), projectOf(other), "two apps of the same name do not share their data");
    assert.equal(JSON.parse(one["package.json"] ?? "").name, name);
    assert.equal(settingsIn(one[".env"])["APP__CORE__DATABASE_NAME"], `${name.replaceAll("-", "_")}_dev`);
  }
});

test("RFC 26 rule 44: (S) the printed cd is one word for the shell, whatever the folder is called", (t) => {
  const { app, result } = made(t, "it's $(touch hit) `x` \"");
  const [{ commands }] = result.next;
  assert.equal(execFileSync("sh", ["-c", `${commands[0]} && pwd`], { encoding: "utf8" }), `${app}\n`);
  assert.equal(existsSync(join(app, "hit")), false);
});

test("RFC 26 rule 43: stopped after any file, the next create makes all of it new", async (t) => {
  const { files } = made(t);
  const above = folderWith(t, {});
  for (let count = 0; count <= names.length; count += 1) {
    const app = join(above, `after-${count}`);
    mkdirSync(app);
    writeFileSync(join(app, ".creating"), "");
    for (const name of names.slice(0, count)) {
      mkdirSync(dirname(join(app, name)), { recursive: true });
      writeFileSync(join(app, name), "half of i", { mode: 0o644 });
    }
    const all = newApp(app, "postgres");
    const place = await placeFor(app, all);
    assert.ok(place.ok);
    assert.equal(await writeApp(place, all), undefined);
    const again = contentOf(app);
    assert.deepEqual(Object.keys(again), names);
    assert.equal(again["schema/ticket.json"], files["schema/ticket.json"]);
    assert.match(again[".env"] ?? "", /^DATABASE_ADMIN_PASSWORD=[\w-]{43}$/mu);
    assert.equal(statSync(join(app, ".env")).mode & 0o777, 0o600);
  }
});
