import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const only = (engine: string, what: string) => `if (server.engine === "${engine}") { ${what} }`;

const passes = file("passes.cjs", 'test("works", () => {});');

async function run(program: string, files: string[], settings: Partial<Settings> = {}) {
  const lines: string[] = [];
  const passed = await testOnDatabases({
    root: folder,
    files,
    program,
    seconds: 30,
    secondsToWarn: 30,
    secondsToStart: 30,
    cases: [],
    broken: [],
    report: (line) => lines.push(line),
    ...settings,
  });
  // How long a file took is another number each time, so only the test about it looks at that.
  return { passed, lines: lines.map((line) => line.replaceAll(/, \d+ s(?=[;)])/gu, "")) };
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

test("a file gets the address of one server, its certificate and a database", async () => {
  const { program } = standIn("address");
  const name = file(
    "address.cjs",
    `const assert = require("node:assert/strict");
test("address", () => {
  const { password, database, ...rest } = server;
  assert.match(password, /^[0-9a-f]{32}$/);
  assert.match(database, /^test_[0-9a-f]{16}$/);
  assert.deepEqual(rest, server.engine === "postgres"
    ? { engine: "postgres", host: "127.0.0.1", port: 40001, user: "postgres", ca: "a certificate\\n" }
    : { engine: "mariadb", host: "127.0.0.1", port: 40002, user: "root", ca: "a certificate\\n" });
});`,
  );
  const { passed, lines } = await run(program, [name]);
  assert.equal(passed, true, lines.join("\n"));
});

/** The names after these words in what the server was told, in their order. */
const named = (calls: Call[], words: string) =>
  calls.flatMap(({ args }) => new RegExp(`${words} (\\w+)`, "u").exec(args.join(" "))?.[1] ?? []);

test("each file gets a database of its own on each server, and exactly that one is removed", async () => {
  const { program, calls } = standIn("own-database");
  const fails = file("fails-too.cjs", 'test("works", () => { throw new Error("wrong"); });');
  await run(program, [passes, fails]);
  const made = named(calls(), "CREATE DATABASE");
  assert.equal(new Set(made).size, 4);
  assert.deepEqual(named(calls(), "DROP DATABASE").sort(), made.sort());
});

test("a file whose database cannot be made fails with the reason, and does not run", async () => {
  const { program, calls } = standIn(
    "not-made",
    'if (args.includes("psql") && args.join(" ").includes("CREATE")) { console.error("disk full"); process.exit(1); }',
  );
  const name = file(
    "marks.cjs",
    `require("node:fs").writeFileSync("ran-on-" + server.engine, "");\n${only("mariadb", 'test("works", () => {});')}`,
  );
  const { passed, lines } = await run(program, [name]);
  assert.equal(passed, false);
  assert.deepEqual(lines.join("\n").trimEnd().split(/\n+/u), [
    "FAILED marks.cjs: on postgres its database could not be made",
    "       disk full",
    "test:db FAILED: marks.cjs",
  ]);
  assert.deepEqual(
    ["postgres", "mariadb"].map((engine) => existsSync(join(folder, `ran-on-${engine}`))),
    [false, true],
  );
  assert.equal(named(calls(), "DROP DATABASE").length, 1);
});

test("a database that is left fails the run and is named, beside what is wrong with the file", async () => {
  const { program, calls } = standIn(
    "not-removed",
    'if (args.includes("psql") && args.join(" ").includes("DROP")) { console.error("still in use"); process.exit(1); }',
  );
  const wrong = file("wrong.cjs", `test("works", () => { ${only("postgres", 'throw new Error("wrong here")')} });`);
  const { passed, lines } = await run(program, [passes, wrong]);
  assert.equal(passed, false);
  const [first, second] = calls()
    .filter(({ args }) => args.includes("psql"))
    .flatMap((call) => named([call], "CREATE DATABASE"));
  assert.deepEqual(
    lines.filter((line) => /^\S/u.test(line)),
    [
      `FAILED passes.cjs: on postgres its database ${first} is left`,
      `FAILED wrong.cjs: on postgres exit code 1; its database ${second} is left`,
      "test:db FAILED: passes.cjs, wrong.cjs",
    ],
  );
  assert.match(lines.join("\n"), /wrong here.*^ {7}still in use$/msu);
});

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

test("a file that comes near its time limit is named at the end, and nothing fails by it", async () => {
  const { program } = standIn("slow");
  const waits = only("mariadb", "await new Promise((done) => setTimeout(done, 2200));");
  const slow = file("slow.cjs", `test("waits", async () => { ${waits} });`);
  const lines: string[] = [];
  const report = (line: string) => lines.push(line);
  const { passed } = await run(program, [slow, passes], { secondsToWarn: 2, report });
  assert.equal(passed, true, lines.join("\n"));
  const [first = "", second = "", named = "", advice = "", ...last] = lines;
  assert.match(
    first,
    /^ok {5}slow\.cjs \(postgres: 1 passed, 0 skipped, \d+ s; mariadb: 1 passed, 0 skipped, \d+ s\)$/u,
  );
  assert.match(second, /^ok {5}passes\.cjs /u);
  assert.match(named, /^SLOW {3}slow\.cjs: \d+\.\d seconds on mariadb, and after 30 it is stopped$/u);
  assert.match(advice, /Split such a file/u);
  assert.deepEqual(last, ["test:db passed"]);
});

for (const [name, change, problem, secondsToStart = 30] of [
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
    // Both, so that a busy computer cannot make the other one late as well.
    "that never answers",
    'if (command === "exec") { console.error("no connection"); process.exit(2); }',
    /^(?:FAILED (?:postgres|mariadb): the server did not answer within 1 seconds\n {7}no connection\s*){2}$/,
    1,
  ],
] as const) {
  test(`no file runs on a server ${name}, and both are removed`, async () => {
    const { program, calls } = standIn(`server ${name}`.replaceAll(" ", "-"), change);
    const { passed, lines } = await run(program, [passes], { secondsToStart });
    assert.equal(passed, false);
    assert.match(lines.slice(0, -1).join("\n").trimEnd(), problem);
    assert.match(lines.at(-1) ?? "", /^test:db FAILED: (?:postgres|mariadb|postgres, mariadb)$/);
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
    copies: 1,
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

/** Says this in place of a start, for so many containers of PostgreSQL. */
const refuses = (text: string, times: number) => `if (command === "run" && args.includes("127.0.0.1::5432")) {
  const { readdirSync } = require("node:fs");
  const before = readdirSync(${JSON.stringify(folder)}).filter((one) => one.startsWith(${JSON.stringify("refused-")} + process.argv[1].split("/").at(-1)));
  if (before.length < ${times}) {
    writeFileSync(process.argv[1].replace(/[^/]+$/, (own) => "refused-" + own + before.length), "");
    console.error(${JSON.stringify(text)});
    process.exit(126);
  }
}`;
const taken = "Error: rootlessport listen tcp 127.0.0.1:46749: bind: address already in use";

test("a server whose port was just taken by another program starts in another container", async () => {
  const { program, calls } = standIn("taken-once", refuses(taken, 1));
  const { passed, lines } = await run(program, [passes]);
  assert.deepEqual([passed, lines.at(-1)], [true, "test:db passed"]);
  assert.equal(lines.filter((line) => line === "again  postgres: another program has just taken its port").length, 1);
  const names = starts(calls()).map(({ args }) => nameIn(args));
  assert.deepEqual([names.length, new Set(names).size], [3, 3]);
  const removed = calls().flatMap(({ args }) => (args[0] === "rm" ? [args.at(-1)] : []));
  assert.deepEqual(new Set(removed), new Set(names), "nothing is left");
});

test("any other error at the start ends the run with its text, and so does a port that is taken each time", async () => {
  const other = "Error: rootlessport listen tcp 127.0.0.1:80: bind: permission denied";
  for (const [name, text, containers] of [
    ["not-allowed", other, 1],
    ["always-taken", taken, 3],
    // What a server says of a port in its container.
    ["in-container", "Bind on TCP/IP port: Address already in use", 1],
  ] as const) {
    const { program, calls } = standIn(name, refuses(text, 9));
    const { passed, lines } = await run(program, [passes]);
    assert.equal(passed, false);
    assert.ok(lines.includes("FAILED postgres: the server ended before it answered"), lines.join("\n"));
    assert.ok(lines.some((line) => line.includes(text)));
    const ofPostgres = starts(calls()).filter(({ args }) => args.includes("127.0.0.1::5432"));
    assert.equal(ofPostgres.length, containers, name);
    const removed = calls().flatMap(({ args }) => (args[0] === "rm" ? [args.at(-1)] : []));
    assert.ok(
      ofPostgres.every(({ args }) => removed.includes(nameIn(args))),
      "something is left",
    );
  }
});

test("a test of an example hears of its server in a list alone, which only its owner can read and which is always removed", async (t) => {
  const { program } = standIn("example");
  // The list is made in here, so that one that is left would be found.
  const place = join(folder, "place");
  const { TMPDIR: before } = process.env;
  t.after(() => {
    process.env["TMPDIR"] = before ?? "";
  });
  mkdirSync(place);
  process.env["TMPDIR"] = place;
  mkdirSync(join(folder, "examples/shop"), { recursive: true });
  const example = (name: string, text: string) => {
    writeFileSync(join(folder, "examples/shop", name), `const { test } = require("node:test");\n${text}\n`);
    return `examples/shop/${name}`;
  };
  const told = join(folder, "told");
  const passing = example(
    "passing.cjs",
    `const { appendFileSync, readFileSync, statSync } = require("node:fs");
const { APP_TEST_SETUPS_FILE: list, TEST_DATABASE: other = "nothing" } = process.env;
const [{ engine, database }, ...more] = JSON.parse(readFileSync(list, "utf8"));
const mode = (statSync(list).mode & 0o777).toString(8);
const facts = { engine, hasDatabase: database !== undefined, more, mode, other };
appendFileSync(${JSON.stringify(told)}, JSON.stringify(facts) + "\\n");
test("works", () => {});`,
  );
  const { passed, lines } = await run(program, [passing]);
  assert.equal(passed, true, lines.join("\n"));
  const heard = readFileSync(told, "utf8").trim().split("\n").sort();
  assert.deepEqual(
    heard.map((line) => JSON.parse(line)),
    ["mariadb", "postgres"].map((engine) => ({ engine, hasDatabase: true, more: [], mode: "600", other: "nothing" })),
  );
  assert.deepEqual(readdirSync(place), []);

  const red = example("red.cjs", 'test("fails", () => { throw new Error("red"); });');
  const endless = example("endless.cjs", "setInterval(() => {}, 1000);");
  const failed = await run(program, [red, endless], { seconds: 1 });
  assert.equal(failed.lines.at(-1), `test:db FAILED: ${red}, ${endless}`);
  assert.deepEqual(readdirSync(place), []);
});

test("a file that compares the servers runs once, and its list has both, each with an empty database", async () => {
  const { program, calls } = standIn("comparing");
  const told = join(folder, "compared");
  writeFileSync(
    join(folder, "shop.both.db-test.ts"),
    `import { appendFileSync, readFileSync } from "node:fs";
import { test } from "node:test";
appendFileSync(${JSON.stringify(told)}, readFileSync(process.env.APP_TEST_SETUPS_FILE, "utf8") + "\\n");
test("works", () => {});`,
  );
  const { passed, lines } = await run(program, ["shop.both.db-test.ts"]);
  assert.deepEqual(
    { passed, lines },
    { passed: true, lines: ["ok     shop.both.db-test.ts (both: 1 passed, 0 skipped)", "test:db passed"] },
  );
  const [heard = "[]", ...more] = readFileSync(told, "utf8").trim().split("\n");
  assert.deepEqual(more, []);
  const servers: { engine: string; database: string }[] = JSON.parse(heard);
  assert.deepEqual(
    servers.map(({ engine }) => engine),
    ["postgres", "mariadb"],
  );
  const own = servers.map(({ database }) => database).sort();
  assert.deepEqual(named(calls(), "CREATE DATABASE").sort(), own);
  assert.deepEqual(named(calls(), "DROP DATABASE").sort(), own);
});

for (const [word, problem, removed] of [
  ["CREATE", /its database could not be made$/u, 1],
  ["DROP", /its database test_\w+ is left$/u, 2],
] as const) {
  test(`a file that compares the servers fails if ${word} DATABASE fails on one of them`, async () => {
    const { program, calls } = standIn(
      `comparing-${word}`,
      `if (args.includes("psql") && args.join(" ").includes("${word}")) { console.error("disk full"); process.exit(1); }`,
    );
    writeFileSync(join(folder, "one.both.db-test.ts"), 'import { test } from "node:test";\ntest("works", () => {});');
    const { passed, lines } = await run(program, ["one.both.db-test.ts"]);
    assert.equal(passed, false);
    assert.match(lines[0] ?? "", problem);
    assert.match(lines.join("\n"), /^ {7}disk full$/mu);
    assert.equal(named(calls(), "DROP DATABASE").length, removed);
  });
}
