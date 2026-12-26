// A new app, made by the real program (RFC 26 rules 42 to 46). Whether it runs, tests/create.db-test.ts shows.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
import { checked, folderWith, run, runBeside } from "./support/program.ts";

const repository = join(import.meta.dirname, "../../../..");
const contentOf = (folder: string) => {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(files.sort().map((path) => [path.slice(folder.length + 1), readFileSync(path, "utf8")]));
};
const names = [
  ...[
    ".dockerignore",
    ".env",
    ".env.tests.json",
    ".gitignore",
    "access/roles.ts",
    "actions/report.ts",
    "app.config.json",
    "compose.yaml",
  ],
  ...["database-accounts.sh", "migrations/20261224000000-first.json", "package.json", "schema/ticket.json"],
  ...["tests/report.test.ts", "tsconfig.json"],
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
    ...{ name: "desk", version: "0.1.0", private: true, type: "module", scripts: { test: "node --test" } },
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
  const secrets = [
    ...["APP_KEY", "DATABASE_APP_PASSWORD", "DATABASE_MIGRATION_PASSWORD"],
    ...["DATABASE_ADMIN_PASSWORD", "DATABASE_TESTS_PASSWORD"],
  ];
  const all = [one, other].flatMap((settings) => secrets.map((name) => settings[name]));
  assert.equal(new Set(all).size, 10);
  for (const secret of all) {
    assert.match(secret, /^[\w-]{43}$/u);
  }
  const { APP__CORE__DATABASE_PORT: port, COMPOSE_PROJECT_NAME: project, ...others } = one;
  assert.match(project, /^desk-[0-9a-f]{8}$/u);
  assert.ok(Number(port) >= 20_000 && Number(port) < 30_000);
  assert.deepEqual(Object.fromEntries(Object.entries(others).filter(([name]) => !secrets.includes(name))), {
    ...{ APP__CORE__ENVIRONMENT: "development", APP__CORE__SIGN_UP: "true", APP__CORE__APP_KEY: "env:APP_KEY" },
    APP__CORE__SIGN_UP_ROLE: "agent",
    ...{ APP__CORE__DATABASE_ENGINE: "postgres", APP__CORE__DATABASE_HOST: "127.0.0.1" },
    ...{ APP__CORE__DATABASE_NAME: "desk_dev", APP__CORE__DATABASE_USER: "app", APP__CORE__DATABASE_TLS: "false" },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:DATABASE_APP_PASSWORD", APP__CORE__DATABASE_MIGRATION_USER: "migrations" },
    ...{ APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:DATABASE_MIGRATION_PASSWORD", DATABASE_TESTS_NAME: "desk_test" },
  });
});

test("RFC 26 rule 45: (S) only its owner reads the two files with passwords, git sees neither them nor the cookies, and no other file has a secret", (t) => {
  const { app, files } = made(t);
  const closed = [".env", ".env.tests.json"];
  assert.deepEqual(
    closed.map((name) => statSync(join(app, name)).mode & 0o777),
    [0o600, 0o600],
  );
  const git = (...args: string[]) => execFileSync("git", ["-C", app, ...args], { encoding: "utf8" });
  git("init", "--quiet");
  writeFileSync(join(app, ".env.cookies"), "");
  const seen = git("status", "--porcelain", "--untracked-files=all");
  assert.deepEqual(
    seen.trimEnd().split("\n"),
    names.filter((name) => !closed.includes(name)).map((name) => `?? ${name}`),
  );
  const settings = settingsIn(files[".env"]);
  const secrets = Object.values(settings).filter((value) => String(value).length === 43);
  const others = Object.entries(files).flatMap(([name, text]) => (closed.includes(name) ? [] : [text]));
  assert.ok(secrets.length === 5 && !secrets.some((secret) => others.join("").includes(String(secret))));
  // An image leaves out what Git leaves out, and what Git or the app keeps for itself.
  const linesOf = (name: string) => files[name]?.trimEnd().split("\n") ?? [];
  assert.deepEqual(linesOf(".dockerignore"), [...linesOf(".gitignore"), ".git/", ".run/"]);
  // It would let strangers in where the app runs in production.
  assert.doesNotMatch(others.join(""), /SIGN_UP|signUp/u);
  // The server of compose.yaml, with the account for tests and nothing else.
  assert.deepEqual(JSON.parse(files[".env.tests.json"] ?? ""), [
    {
      ...{ engine: "postgres", host: "127.0.0.1", port: Number(settings["APP__CORE__DATABASE_PORT"]) },
      ...{ database: "desk_test", user: "tests", password: settings["DATABASE_TESTS_PASSWORD"] },
    },
  ]);
});

test("(S) with the .env of a new app, no server starts in production, and it says what to do", async (t) => {
  const { app } = made(t);
  mkdirSync(join(app, "node_modules"));
  symlinkSync(join(repository, "node_modules/@unpublished"), join(app, "node_modules/@unpublished"));
  assert.equal(run(app, "resolve").status, 0);
  const onServer = {
    ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
    APP__CORE__DATABASE_HOST: "db.invalid",
  };
  const { status, stdout, stderr } = await runBeside(app, ["start"], onServer);
  assert.equal(status, 1, stdout);
  const refused = `${stdout}${stderr}`;
  assert.equal(refused.match(/security\.unsafe_start/gu)?.length, 2, refused);
  assert.match(refused, /APP__CORE__SIGN_UP outside[\s\S]*APP__CORE__SIGN_UP_ROLE outside/u);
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
        ["DATABASE_TESTS_NAME", from("DATABASE_TESTS_NAME")],
        ["DATABASE_TESTS_PASSWORD", from("DATABASE_TESTS_PASSWORD")],
      ],
    );
    assert.doesNotMatch(text, /env_file|APP_KEY|^name:/mu);
  });
}

test("RFC 26 rule 46: (S) of the name of the folder, only plain letters get into a file", () => {
  for (const [folder, name, database] of [
    ["Help Desk", "helpdesk", "helpdesk"],
    ["2nd-shop", "app-2nd-shop", "app_2nd_shop"],
    ["a\"b: $(x) 'c", "abxc", "abxc"],
    ["Ünï", "n", "n"],
    ["店", "app-", "app_"],
    // The account for tests has every right on a database whose name begins with "check_".
    ["Check-in", "check-in", "app_check_in"],
    ["check", "check", "app_check"],
    ["checkout", "checkout", "checkout"],
  ] as const) {
    const [one = {}, other = {}] = [1, 2].map(() =>
      Object.fromEntries(newApp(join("/apps", folder), "postgres").map(({ path, text }) => [path, text])),
    );
    const projectOf = (files: Record<string, string>) => settingsIn(files[".env"])["COMPOSE_PROJECT_NAME"];
    assert.match(projectOf(one), new RegExp(`^${name}-[0-9a-f]{8}$`, "u"));
    assert.notEqual(projectOf(one), projectOf(other), "two apps of the same name do not share their data");
    assert.equal(JSON.parse(one["package.json"] ?? "").name, name);
    const { APP__CORE__DATABASE_NAME: own, DATABASE_TESTS_NAME: ofTests } = settingsIn(one[".env"]);
    assert.deepEqual([own, ofTests], [`${database}_dev`, `${database}_test`]);
  }
});

test("RFC 26 rule 46: (S) the script gives the account for tests only its own databases, and refuses a name that is one of them", (t) => {
  /** What the server is asked. Nothing, if the script has refused. */
  const askedBy = (engine: "postgres" | "mariadb", names: Readonly<Record<string, string>>) => {
    const script = newApp("/apps/desk", engine).find(({ path }) => path === "database-accounts.sh")?.text ?? "";
    const place = folderWith(t, {});
    writeFileSync(join(place, "accounts.sh"), script);
    for (const server of ["psql", "mariadb"]) {
      writeFileSync(join(place, server), "#!/bin/sh\ncat > asked.sql\n", { mode: 0o755 });
    }
    const passwords = { DATABASE_APP_PASSWORD: "a", DATABASE_MIGRATION_PASSWORD: "m", DATABASE_TESTS_PASSWORD: "t" };
    const { status, stderr } = spawnSync("sh", ["-c", ". ./accounts.sh"], {
      encoding: "utf8",
      cwd: place,
      env: { PATH: `${place}:${process.env["PATH"]}`, MARIADB_ROOT_PASSWORD: "r", ...passwords, ...names },
    });
    const asked = join(place, "asked.sql");
    // A script that is broken would end with an error too.
    const isRefused = status === 1 && stderr.includes("belong to the tests");
    return { isRefused, asked: existsSync(asked) ? readFileSync(asked, "utf8") : "" };
  };
  const good = { DATABASE_NAME: "help_desk_dev", DATABASE_TESTS_NAME: "help_desk_test" };
  const grants = askedBy("mariadb", good).asked.match(/^GRANT .*$/gmu);
  assert.deepEqual(grants, [
    "GRANT ALL PRIVILEGES ON `help\\_desk\\_dev`.* TO migrations@'%' WITH GRANT OPTION;",
    "GRANT ALL PRIVILEGES ON `help\\_desk\\_test`.* TO tests@'%';",
    "GRANT ALL PRIVILEGES ON `check\\_________________`.* TO tests@'%';",
  ]);
  assert.match(askedBy("postgres", good).asked, /^CREATE ROLE tests LOGIN CREATEDB PASSWORD :'tests';$/mu);
  for (const engine of ["postgres", "mariadb"] as const) {
    for (const wrong of [{ DATABASE_NAME: "check_in_dev" }, { DATABASE_TESTS_NAME: "Check_in" }]) {
      assert.deepEqual(askedBy(engine, { ...good, ...wrong }), { isRefused: true, asked: "" });
    }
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
    assert.equal(statSync(join(app, ".env.tests.json")).mode & 0o777, 0o600);
  }
});
