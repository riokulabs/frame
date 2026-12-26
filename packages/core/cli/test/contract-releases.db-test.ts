// `migrate contract` with an older release that still runs or wants to start again, and what --try shows of what is open.
import assert from "node:assert/strict";
import { test } from "node:test";
import { production, running, startAnywhere, startOnServer } from "./support/starting.ts";
import { appWithReleases, text } from "./support/two-releases.ts";

const first = ({ stdout }: { readonly stdout: string }) => stdout.split("\n", 1)[0];
const secret = "s3cret";

test("(S) an older release goes on after a refusal, and cannot start any more once its migration is finished", async (t) => {
  const { old, variables, made, age, journal, contract, target } = await appWithReleases(t, [text("note")]);
  const [, file = ""] = made;
  const yes = `--target=${target}`;
  await age(file, 25);
  const before = await journal();
  const ended = await startOnServer(old, variables, async () => {
    const [tried, refused] = [await contract(["--try"]), await contract([yes])];
    assert.deepEqual([tried.status, refused.status, first(refused)], [0, 1, "error migration.still_in_use"]);
    assert.match(
      tried.stdout,
      /Not now, migration\.still_in_use: .*\n.*\nNo older release .*\nNothing was changed\.\n/u,
    );
  });
  assert.deepEqual(ended, running);
  await age(file, 1);
  assert.equal(first(await contract([yes])), "error migration.too_early");
  await age(file, 25);
  assert.deepEqual((await journal()).lease, before.lease, "no run began");
  assert.deepEqual(await startOnServer(old, variables), running);

  const done = await contract([yes]);
  assert.deepEqual(done, {
    ...{ status: 0, stderr: "" },
    stdout: `Finished:\n  ${file}\nThis database counts as production.\n`,
  });
  const late = await startAnywhere(old, { ...production, ...variables });
  assert.equal(late.code, 1);
  assert.match(late.stderr, /migration\.release_too_old[\s\S]*Start a newer release/iu);
  const again = await contract([yes]);
  assert.deepEqual([again.status, first(again)], [0, "Nothing to do: every migration is finished."]);
});

test("(S) --try shows what is open and changes nothing, and what this version cannot do stays as it is", async (t) => {
  const strict = [text("level", { required: true, fill: "none" }), text("code", { required: true })];
  const { made, statement, age, journal, contract, target } = await appWithReleases(t, [text("note")], strict);
  const [, noted = "", stricter = ""] = made;
  const company = "019b0000-0000-7000-8000-0000000000aa";
  const add = (number: number, name: string) =>
    statement(
      `INSERT INTO customer (workspace_id, id, version, edit_version, created_at, updated_at, name)
        VALUES ('${company}', '019b0000-0000-7000-8000-00000000000${number}', 1, 1, '2026-01-01', '2026-01-01', '${name}')`,
    );
  await add(1, secret);
  await add(2, secret);
  await add(3, "Kim");
  await age(noted, 25);
  const rows = () => statement("SELECT * FROM customer ORDER BY id");
  const before = [await journal(), await rows()];
  const early = await contract(["--try"]);
  assert.equal(early.status, 0, early.stdout);
  assert.ok(!early.stdout.includes(target), "without a person, the name of the database is not shown");
  assert.match(early.stdout, /Run it in a terminal to see the name of the database\./u);
  await age(stricter, 25);
  const aged = [await journal(), await rows()];
  const { stdout } = await contract(["--try", "--json"]);
  const { result } = JSON.parse(stdout);
  const [one, two] = result.open;
  assert.deepEqual([result.isTried, result.target, result.done, result.isRunning], [true, null, [], false]);
  assert.deepEqual(one, { file: noted, isBegun: false, binds: [], removes: [], fills: [], stopped: null });
  assert.deepEqual(
    [two.file, two.fills, two.stopped.code],
    [stricter, [{ column: "customer.level", records: 3 }], "migration.records_left"],
  );
  assert.deepEqual(
    two.binds.map(({ column, rule }: Record<string, string>) => `${column} ${rule}`),
    ["customer.level required", "customer.code required"],
  );
  assert.ok(!(early.stdout + stdout).includes(secret), "no value of a record is shown");
  assert.deepEqual([await journal(), await rows()], aged);
  assert.deepEqual(before[1], aged[1]);

  // The first one can go. The second one waits, and says why.
  const some = await contract([`--target=${target}`, "--json"]);
  const answer = JSON.parse(some.stdout);
  assert.deepEqual([some.status, answer.ok, answer.result.done], [0, true, [noted]]);
  assert.deepEqual(
    answer.result.open.map((left: { file: string; stopped: { code: string } | null }) => [
      left.file,
      left.stopped?.code,
    ]),
    [[stricter, "migration.records_left"]],
  );
  const left = await contract([`--target=${target}`]);
  assert.deepEqual([left.status, first(left)], [1, "error migration.records_left"]);
  assert.match(left.stdout, /customer\.code is empty \(3\)/u);
  await statement("UPDATE customer SET code = 'A1'");
  const cannot = await contract([`--target=${target}`]);
  assert.deepEqual([cannot.status, first(cannot)], [1, "error migration.unsupported_change"]);
  await add(4, "Ada"); // Without a code: nothing was bound.
  assert.equal((await rows()).length, 4);
});

test("(S) what an older release gave out twice stops the migration that forbids it, and nobody is named", async (t) => {
  const host = { id: "fld_host", name: "host", type: "relation", target: "customer", onDelete: "unlink" };
  const takes = [{ id: "tak_host", thing: "host" }];
  const { made, statement, age, contract, target } = await appWithReleases(t, [host], { takes });
  const [, added = "", strict = ""] = made;
  const company = "019b0000-0000-7000-8000-0000000000aa";
  const idOf = (number: number) => `019b0000-0000-7000-8000-00000000000${number}`;
  for (const [number, guestOf] of [[1], [2, 1], [3, 1]] as const) {
    const values = `'${company}', '${idOf(number)}'`;
    await statement(
      `INSERT INTO sys_record (workspace_id, id, collection, state) VALUES (${values}, 'app.col_customer', 'live')`,
    );
    await statement(
      `INSERT INTO customer (workspace_id, id, version, edit_version, created_at, updated_at, name, host_id) VALUES
        (${values}, 1, 1, '2026-01-01', '2026-01-01', '${secret}', ${guestOf ? `'${idOf(guestOf)}'` : "NULL"})`,
    );
  }
  await age(added, 25);
  await age(strict, 25);
  const { stdout: tried } = await contract(["--try"]);
  assert.match(tried, /customer\.tak_host never gives out more than there is/u);
  const some = await contract([`--target=${target}`]);
  assert.equal(some.status, 0, some.stdout);
  assert.match(some.stdout, /^Finished:\n.*step-0[\s\S]*Not now, migration\.given_out_twice: .*: 2 records /u);
  assert.ok(![secret, company, idOf(1)].some((one) => some.stdout.includes(one)), some.stdout);

  await statement(`UPDATE customer SET host_id = NULL WHERE id = '${idOf(3)}'`);
  const done = await contract([`--target=${target}`]);
  assert.equal(first(done), "Finished:");
  assert.deepEqual(await statement("SELECT record, thing FROM sys_taken"), [{ record: idOf(2), thing: idOf(1) }]);
});
