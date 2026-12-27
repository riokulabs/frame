// `migrate contract` on each server: the real program, and who may say yes to it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { text as whole } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { migrateContract } from "../src/commands/migrate-contract.ts";
import { appWithReleases, text } from "./support/two-releases.ts";

const program = fileURLToPath(new URL("../dist/command.js", import.meta.url));
const first = ({ stdout }: { readonly stdout: string }) => stdout.split("\n", 1)[0];

test("(S) only the name of the database is a yes: no setting, no variable, no pipe and no other word", async (t) => {
  const { app, name, variables, made, age, journal, contract, target } = await appWithReleases(t, [text("note")]);
  const [, file = ""] = made;
  await age(file, 25);
  const before = await journal();
  // Found out before the database is asked, so also without one.
  const none = await contract([], { APP__CORE__DATABASE_PORT: "1" });
  assert.deepEqual([none.status, first(none)], [3, "error cli.missing_value"]);
  const names = {
    TARGET: target,
    APP__TARGET: target,
    APP__CLI__TARGET: target,
    FW_TARGET: target,
    YES: "1",
    CI: "true",
  };
  writeFileSync(
    join(app, ".env"),
    Object.entries(names)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
  assert.equal(first(await contract([], names)), "error cli.missing_value");
  const piped = spawn(process.execPath, [program, "migrate", "contract"], { cwd: app, env: variables });
  piped.stdin.on("error", () => {}).end(`${target}\nyes\n`);
  const [said, [status]] = await Promise.all([whole(piped.stdout), once(piped, "close")]);
  assert.deepEqual([status, first({ stdout: said })], [3, "error cli.missing_value"]);
  for (const wrong of ["yes", name, `${name}@db.example.com:5432`, `${target}0`]) {
    const refused = await contract([`--target=${wrong}`]);
    assert.deepEqual([refused.status, first(refused)], [2, "error cli.wrong_target"], wrong);
    assert.ok(!refused.stdout.includes(target), refused.stdout);
  }

  // Somebody at a terminal.
  t.after(() => {
    for (const key of Object.keys(variables)) {
      delete process.env[key];
    }
  });
  Object.assign(process.env, variables);
  const asked: string[] = [];
  const typing = (answer: string) =>
    migrateContract.run({
      ...{ folder: app, options: {}, isPersonThere: true, agrees: () => assert.fail("A yes is not enough.") },
      warn: () => assert.fail(),
      typed: async (question) => {
        asked.push(question);
        return answer;
      },
    });
  for (const answer of ["yes", "", name, `${target} `]) {
    const { ok, problems } = await typing(answer);
    assert.deepEqual([ok, problems.map(({ code }) => code)], [false, ["cli.wrong_target"]], answer);
  }
  assert.ok(asked.every((question) => question.includes(target) && question.includes(file)));
  assert.match(asked[0] ?? "", /No older release of the app can use this database afterwards/u);
  assert.match(asked[0] ?? "", /This database counts as production\./u);
  assert.deepEqual(await journal(), before);
  const { ok, result } = await typing(target);
  assert.deepEqual([ok, result?.done, result?.open], [true, [file], []]);
  assert.equal((await typing("nobody is asked")).ok, true, "nothing is left to do");
  assert.equal(asked.length, 5);
});

test("while another run is at work it says so, and without the database what to look at", async (t) => {
  const { made, statement, age, journal, contract, target } = await appWithReleases(t, [text("note")]);
  await age(made[1] ?? "", 25);
  await statement("UPDATE sys_migration_lease SET expires_at = '2099-01-01 00:00:00'");
  const before = await journal();
  const busy = await contract([`--target=${target}`]);
  assert.deepEqual([busy.status, first(busy)], [1, "error cli.busy"]);
  const tried = await contract(["--try"]);
  assert.equal(tried.status, 0);
  assert.match(tried.stdout, /Another run is changing this database now\./u);
  assert.deepEqual(await journal(), before);
  const away = await contract(["--try"], { APP__CORE__DATABASE_PORT: "1" });
  assert.deepEqual([away.status, first(away)], [1, "error database.unavailable"]);
});
