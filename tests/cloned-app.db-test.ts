// Somebody clones an app that another person has made with `create` (RFC 26 rules 53 to 56).
import assert from "node:assert/strict";
import { cp, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { runIn } from "./support/guide.ts";
import { engine } from "./support/new-app.ts";
import { created, Newcomer } from "./support/newcomer.ts";

test("RFC 26 rules 53 to 56: an app that was cloned gets files and secrets of its own, starts, and its test runs", async (t) => {
  const { above, packed, newcomer, commands } = await created(t);
  await newcomer.preparesApp(commands);
  const start = commands.find((command) => command.endsWith(" start")) ?? "";
  const call = start.replace(/ start$/u, "");
  // Git left out what .gitignore names.
  const left = ["node_modules", ".types", ".env", ".env.tests.json", ".env.cookies"];
  const clone = new Newcomer(t, above, await freePort(), packed, "Clone");
  await cp(newcomer.app, clone.app, { recursive: true, filter: (path) => !left.includes(basename(path)) });
  await clone.inApp("npm install");
  const refused = await runIn(clone.app, `${call} migrate expand`);
  assert.notEqual(refused.exitCode, 0, "without the command there is no database to go to");
  const said = await clone.inApp(`${call} env create --engine=${engine}`);
  const valuesOf = async (app: string) =>
    (await readFile(join(app, ".env"), "utf8"))
      .split("\n")
      .filter((line) => /^(?:APP_KEY|DATABASE_\w*PASSWORD|COMPOSE_PROJECT_NAME)=/u.test(line))
      .map((line) => line.split("=", 2)[1] ?? "");
  const [first, second] = [await valuesOf(newcomer.app), await valuesOf(clone.app)];
  assert.equal(new Set([...first, ...second]).size, 12, "every key, password and project is another one");
  assert.ok(!second.some((value) => said.includes(value)));
  assert.match(said, /Name a role for them in APP__CORE__SIGN_UP_ROLE/u);
  // The two would have a server each. Here there is one for both, and its accounts have the same names.
  await newcomer.database?.remove();
  for (const step of ["docker compose up --detach --wait", `${call} migrate expand`, start]) {
    await clone.inApp(step);
  }
  assert.equal((await fetch(`http://localhost:${clone.port}/.ready`)).status, 200);
  assert.match(await clone.inApp("npm test"), /^ℹ pass 1$/mu);
  await clone.running?.stop();
});
