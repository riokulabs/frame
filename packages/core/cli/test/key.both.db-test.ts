// `key new tokens` on each server: the real program, as a process of its own.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { type Database, openDatabase, tokenKeysOf } from "@unpublished/database";
import { partsIn, type SentPart } from "../../../../tests/shared/numbers-sent.ts";
import { addressOf, appAfter, host, port, setup } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";

test("(S) it makes a key and never shows one, and ends the others only with a yes that names the database", async (t) => {
  let database: Database | undefined;
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => database?.close());
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const open = await openDatabase({ ...setup, name, max: 1 });
  database = open;
  const keys = () => tokenKeysOf(open, true);
  const shown: string[] = [];
  const runWith = async (more: Record<string, string>, ...args: string[]) => {
    const { status, stdout, stderr } = await runBeside(app, ["key", "new", ...args], { ...addressOf(name), ...more });
    shown.push(stdout, stderr);
    return [status, stdout] as const;
  };
  const run = (...args: string[]) => runWith({}, ...args);

  const [status, stdout] = await run("tokens");
  assert.equal(status, 0, stdout);
  const [newest, first, ...others] = await keys();
  assert.deepEqual([newest?.canSeal, first?.canSeal, others], [false, true, []]);
  assert.match(
    stdout,
    new RegExp(`^Made the key ${newest?.id}\\.\nNew tokens get it from .* nobody has to replace a token\\.\n$`, "u"),
  );

  const target = `${name}@${host}:${port}`;
  for (const [args, wanted, code] of [
    [[], 3, "cli.missing_value"],
    [["app"], 2, "cli.invalid_value"],
    [["tokens", "--old-ends=soon"], 2, "cli.invalid_value"],
    [["tokens", "--old-ends=now"], 3, "cli.missing_value"],
    [["tokens", "--old-ends=now", "--target=other@localhost:1"], 2, "cli.wrong_target"],
    [["tokens", "--target=other@localhost:1"], 2, "cli.wrong_target"],
  ] as const) {
    const [failed, text] = await run(...args);
    assert.deepEqual([failed, text.split("\n", 1)], [wanted, [`error ${code}`]]);
    assert.ok(!text.includes(target), text);
  }
  assert.equal((await keys()).length, 2, "nothing was changed");
  // A missing yes is found out before the database is asked.
  const away = await runWith({ APP__CORE__DATABASE_PORT: "1" }, "tokens", "--old-ends=now");
  assert.deepEqual([away[0], away[1].split("\n", 1)], [3, ["error cli.missing_value"]]);

  const sent: SentPart[] = [];
  const collector = createServer(async (incoming, response) => {
    sent.push(...partsIn(Buffer.concat(await incoming.toArray())));
    response.end();
  });
  await once(collector.listen(0, "127.0.0.1"), "listening");
  t.after(() => collector.close());
  const at = { OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${(collector.address() as AddressInfo).port}` };
  await runWith(at, "tokens", "--target=zebrafish@localhost:1");
  const [done, said] = await runWith(at, "tokens", "--old-ends=now", `--target=${target}`, "--json");
  const whole = sent.filter(({ parent }) => parent === "");
  assert.deepEqual(
    whole.map((one) => [one.name, one.values]),
    [
      ["key new", { "error.type": "cli.wrong_target" }],
      ["key new", {}],
    ],
  );
  assert.ok(sent.some(({ name: part }) => part === "transaction"));
  assert.equal(JSON.stringify(sent).includes("zebrafish"), false);
  const { ok, result } = JSON.parse(said);
  const left = await keys();
  // An installation that was cut off must not stop a release.
  const broken = `import { registerHooks } from "node:module"; registerHooks({ load(url, about, next) {
    if (url.includes("frame-telemetry")) { throw new Error("cut off"); } return next(url, about); } });`;
  const asked = { ...at, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(broken)}` };
  assert.equal((await runWith(asked, "tokens"))[0], 0);
  assert.match(shown.at(-1) ?? "", /telemetry\.missing/u);
  assert.deepEqual([done, ok, result.stopped, left.map(({ id }) => id)], [0, true, 0, [result.id]]);
  for (const { key } of [newest, first, ...left].filter((one) => one !== undefined)) {
    assert.ok(!shown.join("").includes(key), "a key was shown");
  }
});
