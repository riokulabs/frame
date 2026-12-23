// Files and servers whose ending is known. They run on the real servers before the tests of the packages, and show each
// time that a failure is noticed.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrokenServer, DatabaseCase } from "./databases.ts";
import { kinds } from "./servers.ts";

const start = `import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";

const server = JSON.parse(process.env.TEST_DATABASE);
`;

const answers = `${start}
test("the server is there", async () => {
  const socket = connect(server.port, server.host);
  await new Promise((resolve, reject) => socket.on("connect", resolve).on("error", reject));
  socket.destroy();
  assert.match(server.ca, /^-----BEGIN CERTIFICATE-----/);
});
`;

/** Writes the files below `folder`. */
export function realCases(folder: string): DatabaseCase[] {
  const none = "no test ran in it";
  const cases: [name: string, text: string, onPostgres?: string | undefined, onMariadb?: string, seconds?: number][] = [
    ["a file that passes", answers],
    ["a file that fails", `${start}test("fails", () => assert.fail());\n`, "exit code 1", "exit code 1"],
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
      "a file that never ends",
      `${start}test("waits", () => new Promise(() => setInterval(() => {}, 1000)));\n`,
      "stopped after 2 seconds",
      "stopped after 2 seconds",
      2,
    ],
  ];
  mkdirSync(folder, { recursive: true });
  return cases.map(([name, text, postgres, mariadb, seconds = 30]) => {
    const file = `${name.replaceAll(" ", "-")}.mjs`;
    writeFileSync(join(folder, file), text);
    return { name, root: folder, file, seconds, problems: { postgres, mariadb } };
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
