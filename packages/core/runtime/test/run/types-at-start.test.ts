// The names for TypeScript at each start in development (RFC 46 rule 14). No app here gets further than to a database that
// is not there, so none listens.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appWith, example, migrated, noServer, production, stopWhenItWaits } from "../support/example-app.ts";

type Variables = Readonly<Record<string, string>>;

/** Says whether the file is there when the app waits for its database, before it starts anything or listens. */
const script = `import { existsSync } from "node:fs"; import { runApp } from "@unpublished/runtime"; ${stopWhenItWaits}
  process.on("SIGTERM", () => console.log(existsSync(process.argv[1] + "/.types/app.d.ts") ? "with" : "without"));
  await runApp(process.argv[1]);`;
async function start(app: string, variables: Variables = noServer) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    ...{ cwd: import.meta.dirname, env: { PATH: process.env["PATH"], ...variables }, timeout: 20_000 },
  });
  const output = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
    });
  }
  const [status] = await once(child, "close");
  const said = output.stderr.match(/^(?:error|warning|waiting) \S+$/gmu) ?? [];
  const lines = output.stdout.trim().split("\n");
  const entries = lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line).event);
  return { status, stdout: lines.filter((line) => !line.startsWith("{")).join("\n"), said, entries };
}
const waits = "waiting database.unavailable";

const { APP__CORE__ENVIRONMENT: word, ...address } = noServer;

test("RFC 46 rule 14: in production nothing is written, also for test, no word, and a database from elsewhere", async () => {
  const { APP__CORE__DATABASE_NAME: _, ...withoutName } = noServer;
  const cases: [name: string, variables: Variables, core: object][] = [
    ["production", { ...address, APP__CORE__ENVIRONMENT: "production" }, {}],
    ["test", { ...address, APP__CORE__ENVIRONMENT: "test" }, {}],
    ["no word", address, {}],
    ["elsewhere", withoutName, { databaseName: "helpdesk" }],
  ];
  const ended = await Promise.all(
    cases.map(async ([name, variables, core]) => {
      const config = { ...example["app.config.json"], settings: { core } };
      const app = await migrated(await appWith({ ...example, "app.config.json": config }));
      return [name, await start(app, { ...production, ...variables }), existsSync(join(app, ".types"))];
    }),
  );
  const entries = ["run.warning", "database.waiting", "stop.done"];
  const good = { status: 0, stdout: "without", said: ["warning app.release_missing", waits], entries };
  assert.deepEqual(
    ended,
    cases.map(([name]) => [name, good, false]),
  );
});
