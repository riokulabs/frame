// Files and servers whose ending is known. They run on the real servers before the tests of the packages, and show each
// time that a failure is noticed.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrokenServer, DatabaseCase } from "./databases.ts";
import { kinds } from "./servers.ts";

/**
 * The packages have no driver yet, so a file asks with the client in the container of its server. That one goes on with
 * its transaction when the file is stopped.
 */
const start = `import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

import { kinds } from "${pathToFileURL(join(import.meta.dirname, "servers.ts"))}";

const server = JSON.parse(process.env.TEST_DATABASE);
const isPostgres = server.engine === "postgres";
const podman = (...args) => execFileSync("podman", args, { encoding: "utf8" });
function client(...statements) {
  const containers = podman("ps", "--format", "{{.Names}} {{.Ports}}").split("\\n");
  const [container] = containers.find((line) => line.includes("127.0.0.1:" + server.port + "->")).split(" ");
  return ["exec", container, ...kinds.find(({ engine }) => engine === server.engine).sql(statements, server.database)];
}
const ask = (...statements) => podman(...client(...statements));
`;

// Fails when the table is there already.
const makesTable = `${start}
test("the database is empty", () => ask("CREATE TABLE t (n int)"));
`;

const makesAnother = `${makesTable}
test("a database of its own", () => ask("CREATE DATABASE made_by_a_file"));
`;

const staysOpen = `${makesTable}
test("waits", async () => {
  const wait = isPostgres ? "SELECT pg_sleep(60)" : "SELECT SLEEP(60)";
  spawn("podman", client("BEGIN", "INSERT INTO t VALUES (1)", wait), { stdio: "ignore" });
  await new Promise(() => setInterval(() => {}, 1000));
});
`;

// Each one ends only when both have their table.
const meets = `${makesTable}
test("the other one has a database too", async () => {
  const mark = "table-on-" + server.engine + "-";
  writeFileSync(mark + server.database, "");
  while (readdirSync(".").filter((name) => name.startsWith(mark)).length < 2) await sleep(20);
});
`;

const seesTheRest = `${start}
test("only what a file made itself is left of the files before", () => {
  const names = ask(isPostgres ? "SELECT datname FROM pg_database WHERE NOT datistemplate" : "SHOW DATABASES");
  const known = isPostgres ? ["postgres"] : ["information_schema", "mysql", "performance_schema", "sys"];
  assert.deepEqual(names.trim().split("\\n").sort(), [...known, "made_by_a_file", server.database].sort());
});
`;

const answers = `${start}
test("the server is there", async () => {
  const socket = connect(server.port, server.host);
  await new Promise((resolve, reject) => socket.on("connect", resolve).on("error", reject));
  socket.destroy();
  assert.match(server.ca, /^-----BEGIN CERTIFICATE-----/);
});
`;

const twoAtOnce = "two files at once";

/** Writes the files below `folder`. */
export function realCases(folder: string): DatabaseCase[] {
  const none = "no test ran in it";
  const cases: [name: string, text: string, onPostgres?: string | undefined, onMariadb?: string, seconds?: number][] = [
    ["a file that passes", answers],
    ["a file that makes a table", makesTable],
    ["a file that makes the same table, and a database", makesAnother],
    ["a file that fails", `${makesTable}test("fails", () => assert.fail());\n`, "exit code 1", "exit code 1"],
    ["a file without tests", start, none, none],
    [
      "a file with tests for one server only",
      `${start}if (server.engine === "postgres") test("passes", () => {});\n`,
      undefined,
      none,
    ],
    [
      "a file that is skipped on one server",
      `${start}test("passes", { skip: server.engine === "postgres" }, () => {});\n`,
      none,
    ],
    [
      "a file that never ends, with an open transaction",
      staysOpen,
      "stopped after 5 seconds",
      "stopped after 5 seconds",
      5,
    ],
    [twoAtOnce, meets],
    ["a file that looks for what is left", seesTheRest],
  ];
  mkdirSync(folder, { recursive: true });
  return cases.map(([name, text, postgres, mariadb, seconds = 30]) => {
    const file = `${name.replaceAll(/\W+/gu, "-")}.mjs`;
    writeFileSync(join(folder, file), text);
    return { name, root: folder, file, seconds, copies: name === twoAtOnce ? 2 : 1, problems: { postgres, mariadb } };
  });
}

/** One that ends at once, and one of another version than the tests are for. */
export const brokenServers: BrokenServer[] = kinds
  .filter(({ engine }) => engine === "postgres")
  .flatMap((kind) => [
    {
      name: "a server that ends at once",
      kind: { ...kind, command: [...kind.command, "-c", "no_such_setting=1"] },
      reason: /^ended before it answered.*no_such_setting/su,
    },
    {
      name: "a server of another version",
      kind: { ...kind, answer: /^15\./u },
      reason: /^answers "16\..* ssl on", which is not/u,
    },
  ]);
