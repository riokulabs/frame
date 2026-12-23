import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { type DatabaseCase, type Settings, testOnDatabases } from "./databases.ts";
import { kinds } from "./servers.ts";

const folder = mkdtempSync(join(tmpdir(), "databases-"));
after(() => rmSync(folder, { recursive: true }));

interface Call {
  args: string[];
  password?: string;
}

/**
 * A program in the place of podman. Like podman, `run` goes on until its container is removed. `change` stands before
 * the usual behavior and can end the program.
 */
function standIn(name: string, change = ""): { program: string; calls: () => Call[] } {
  const program = join(folder, name);
  const log = `${program}.log`;
  writeFileSync(log, "");
  writeFileSync(
    program,
    `#!${process.execPath}
const { appendFileSync, existsSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const [command, second] = args;
const container = command === "run" ? args[args.indexOf("--name") + 1] : args.find((arg) => arg.startsWith("database-test-"));
const at = (mark) => ${JSON.stringify(`${program}.`)} + container + mark;
const password = process.env.POSTGRES_PASSWORD ?? process.env.MARIADB_ROOT_PASSWORD;
appendFileSync(${JSON.stringify(log)}, JSON.stringify(command === "run" ? { args, password } : { args }) + "\\n");
${change}
if (command === "run") {
  writeFileSync(at(".runs"), "");
  setInterval(() => { if (existsSync(at(".removed"))) process.exit(137); }, 10);
}
if (command === "exec") {
  if (!existsSync(at(".runs"))) process.exit(125);
  const isPostgres = args.includes("psql");
  console.log(args.includes("cat") ? "a certificate" : isPostgres ? "16.15 (Debian) ssl on" : "11.8.10-MariaDB-log ssl YES");
}
if (command === "port") console.log(args[2] === "5432/tcp" ? "127.0.0.1:40001" : "127.0.0.1:40002");
if (command === "rm") writeFileSync(at(".removed"), "");
if (command === "container") process.exit(existsSync(at(".removed")) ? 1 : 0);
`,
    { mode: 0o755 },
  );
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));
  return { program, calls };
}

const start = 'const { test } = require("node:test");\nconst server = JSON.parse(process.env.TEST_DATABASE);\n';

function file(name: string, text: string): string {
  writeFileSync(join(folder, name), `${start}${text}\n`);
  return name;
}

const passes = file("passes.cjs", 'test("works", () => {});');

async function run(program: string, files: string[], settings: Partial<Settings> = {}) {
  const lines: string[] = [];
  const passed = await testOnDatabases({
    root: folder,
    files,
    program,
    seconds: 30,
    secondsToStart: 30,
    cases: [],
    broken: [],
    report: (line) => lines.push(line),
    ...settings,
  });
  return { passed, lines };
}

const nameIn = (args: string[]) => args[args.indexOf("--name") + 1] ?? "";
const starts = (calls: Call[]) => calls.filter(({ args }) => args[0] === "run");

test("each server gets limits, a free name and port, and a password that no list of processes shows", async () => {
  const { program, calls } = standIn("limits");
  assert.deepEqual(await run(program, [passes]), {
    passed: true,
    lines: ["ok     passes.cjs (postgres: 1 passed, 0 skipped; mariadb: 1 passed, 0 skipped)", "test:db passed"],
  });
  const all = calls();
  // Both start at once, so either can be the first.
  const startOn = (port: string) => starts(all).find(({ args }) => args.includes(port));
  const [first, second] = [startOn("127.0.0.1::5432"), startOn("127.0.0.1::3306")];
  assert.equal(starts(all).length, 2);
  for (const [started, port, account, password] of [
    [first, "127.0.0.1::5432", "postgres", "POSTGRES_PASSWORD"],
    [second, "127.0.0.1::3306", "mysql", "MARIADB_ROOT_PASSWORD"],
  ] as const) {
    const args = started?.args ?? [];
    assert.deepEqual(args.slice(0, args.indexOf(password) + 1), [
      "run",
      "--rm",
      ...["--name", nameIn(args)],
      ...["--timeout", "900"],
      ...["--pull", "never"],
      ...["--cpus", "2"],
      ...["--memory", "2g"],
      ...["--memory-swap", "2g"],
      ...["--pids-limit", "512"],
      "--http-proxy=false",
      ...["--cap-drop", "all"],
      ...["--security-opt", "no-new-privileges"],
      ...["--user", account],
      ...["--tmpfs", "/data:rw,mode=1777,size=1g"],
      ...["--publish", port],
      ...["--env", password],
    ]);
    assert.match(started?.password ?? "", /^[0-9a-f]{32}$/);
    assert.ok(!all.some((call) => call.args.some((arg) => arg.includes(started?.password ?? ""))));
    assert.match(nameIn(args), /^database-test-[0-9a-f-]{36}$/);
    const removed = ["rm", "--force", "--ignore", "--volumes", "--time", "0", nameIn(args)];
    assert.equal(all.filter((call) => call.args.join(" ") === removed.join(" ")).length, 1);
  }
  assert.notEqual(nameIn(first?.args ?? []), nameIn(second?.args ?? []));
  assert.notEqual(first?.password, second?.password);
});

test("a file gets the address of one server and its certificate", async () => {
  const { program } = standIn("address");
  const name = file(
    "address.cjs",
    `const assert = require("node:assert/strict");
test("address", () => {
  const { password, ...rest } = server;
  assert.match(password, /^[0-9a-f]{32}$/);
  assert.deepEqual(rest, server.engine === "postgres"
    ? { engine: "postgres", host: "127.0.0.1", port: 40001, user: "postgres", ca: "a certificate\\n" }
    : { engine: "mariadb", host: "127.0.0.1", port: 40002, user: "root", ca: "a certificate\\n" });
});`,
  );
  const { passed, lines } = await run(program, [name]);
  assert.equal(passed, true, lines.join("\n"));
});

const only = (engine: string, what: string) => `if (server.engine === "${engine}") { ${what} }`;

test("a file counts only when its tests ran and passed on both servers", async () => {
  const { program } = standIn("both");
  const files = [
    file("fails.cjs", `test("works", () => { ${only("mariadb", 'throw new Error("wrong here")')} });`),
    file("absent.cjs", only("postgres", 'test("works", () => {});')),
    file("skipped.cjs", 'test("works", { skip: server.engine === "postgres" }, () => {});'),
    passes,
  ];
  const { passed, lines } = await run(program, files);
  assert.equal(passed, false);
  assert.deepEqual(
    lines.filter((line) => /^\S/u.test(line)),
    [
      "FAILED fails.cjs: on mariadb exit code 1",
      "FAILED absent.cjs: on mariadb no test ran in it",
      "FAILED skipped.cjs: on postgres no test ran in it",
      "ok     passes.cjs (postgres: 1 passed, 0 skipped; mariadb: 1 passed, 0 skipped)",
      "test:db FAILED: fails.cjs, absent.cjs, skipped.cjs",
    ],
  );
  assert.match(lines.join("\n"), /^ {7}.*wrong here/m);
});

test("a file that never ends is stopped", async () => {
  const { program } = standIn("endless");
  const name = file("endless.cjs", 'test("waits", () => new Promise(() => setInterval(() => {}, 1000)));');
  const { passed, lines } = await run(program, [name], { seconds: 0.5 });
  assert.equal(passed, false);
  assert.ok(lines.includes("FAILED endless.cjs: on postgres stopped after 0.5 seconds"), lines.join("\n"));
  assert.equal(lines.at(-1), "test:db FAILED: endless.cjs");
});

for (const [name, change, problem] of [
  [
    "that ends at once",
    'if (command === "run" && args.includes("mariadbd")) { console.error("no such setting"); process.exit(1); }',
    /^FAILED mariadb: the server ended before it answered\n {7}no such setting$/,
  ],
  [
    "of another version",
    'if (command === "exec" && args.includes("psql")) { console.log("17.2 ssl on"); process.exit(0); }',
    /^FAILED postgres: the server answers "17\.2 ssl on", which is not /,
  ],
  [
    "without a certificate",
    'if (command === "exec" && args.includes("psql")) { console.log("16.15 ssl off"); process.exit(0); }',
    /^FAILED postgres: the server answers "16\.15 ssl off", which is not /,
  ],
  [
    "that never answers",
    'if (command === "exec" && args.includes("psql")) { console.error("no connection"); process.exit(2); }',
    /^FAILED postgres: the server did not answer within 1 seconds\n {7}no connection$/,
  ],
] as const) {
  test(`no file runs on a server ${name}, and both are removed`, async () => {
    const { program, calls } = standIn(`server ${name}`.replaceAll(" ", "-"), change);
    const { passed, lines } = await run(program, [passes], { secondsToStart: 1 });
    assert.equal(passed, false);
    assert.match(lines.slice(0, -1).join("\n").trimEnd(), problem);
    assert.match(lines.at(-1) ?? "", /^test:db FAILED: (?:postgres|mariadb)$/);
    assert.equal(calls().filter(({ args }) => args[0] === "rm").length, 2);
  });
}

test("a container that is left fails the run", async () => {
  const { program } = standIn("left", 'if (command === "container") process.exit(0);');
  const { passed, lines } = await run(program, [passes]);
  assert.equal(passed, false);
  assert.match(
    lines.at(-1) ?? "",
    /^test:db FAILED: database-test-[0-9a-f-]+ is left, database-test-[0-9a-f-]+ is left$/,
  );
});

test("a known file or server that ends in another way fails the run", async () => {
  const { program } = standIn("known");
  const known: DatabaseCase = {
    name: "a file that fails",
    root: folder,
    file: passes,
    seconds: 30,
    problems: { postgres: "exit code 1", mariadb: undefined },
  };
  const servers = [/^answers/u, /^it was accepted/u].flatMap((reason) =>
    kinds.slice(0, 1).map((kind) => ({ name: `a server with ${reason}`, kind, reason })),
  );
  const { passed, lines } = await run(program, [], { cases: [known], broken: servers });
  assert.equal(passed, false);
  assert.equal(lines[0], 'FAILED a file that fails: on postgres expected "exit code 1", got "undefined"');
  assert.ok(lines.includes("FAILED a server with /^answers/u: expected /^answers/u, got:"), lines.join("\n"));
  assert.equal(lines.at(-1), "test:db FAILED: a file that fails, a server with /^answers/u");
});

test("no such file passes and says so", async () => {
  assert.deepEqual(await run(standIn("none").program, []), {
    passed: true,
    lines: ["test:db passed: none, no file ends in .db-test.ts"],
  });
});

test("without podman nothing passes", async () => {
  for (const files of [[], [passes]]) {
    assert.deepEqual(await run(join(folder, "missing"), files), {
      passed: false,
      lines: ["test:db FAILED: cannot start podman. Install it: these tests run in containers."],
    });
  }
});
