import assert from "node:assert/strict";
import { test } from "node:test";
import { isEmptyDatabase, removeOldTestDatabases } from "../src/test-database.ts";
import { engines, onceOf } from "./support/empty-database.ts";
import { before, namesOn, prepare } from "./support/left-behind.ts";

const once = onceOf(test);

const hour = 60;
const table = "CREATE TABLE sys_test (made_at timestamp NULL)";

for (const engine of engines) {
  once(`${engine}: (S) S-053.3, RFC 33 rule 5: only what a killed run left a day ago is removed`, async (t) => {
    const { setup, killed, strange } = await prepare(t, engine);
    const old = [await killed(25 * hour), await killed(24 * hour + 1)];
    const mark = (minutes: number) => `INSERT INTO sys_test VALUES (${before(engine, minutes)})`;
    const oldMark = [table, mark(30 * hour)];
    const others = [
      ...[await killed(1 * hour), await killed(23 * hour), await killed(24 * hour - 1), await killed(-48 * hour)],
      // Without a mark, or with one that says nothing.
      await strange("check_00000000000000a1"),
      await strange("check_00000000000000a2", table),
      await strange("check_00000000000000a3", "CREATE TABLE sys_test (id int)", "INSERT INTO sys_test VALUES (1)"),
      await strange("check_00000000000000a4", ...oldMark, mark(30 * hour)),
      // Old, but with another name than a run gives.
      await strange("check_0123456789abcdef_prod", ...oldMark),
      await strange("check_0123456789abcdeF", ...oldMark),
      await strange("check_0123456789abcde", ...oldMark),
      await strange("check_0123456789abcdef0", ...oldMark),
      await strange("check_0123456789abcdeg", ...oldMark),
      await strange("my_check_0123456789abcdef", ...oldMark),
    ];
    assert.deepEqual((await namesOn(setup)).toSorted(), [...old, ...others].toSorted());
    await removeOldTestDatabases(setup);
    assert.deepEqual((await namesOn(setup)).toSorted(), others.toSorted());
    assert.equal(await isEmptyDatabase(setup), true);
  });

  test(`${engine}: (S) RFC 33 rule 5: the database of the setup stays, whatever its name and age`, async (t) => {
    const { setup, killed } = await prepare(t, engine);
    const [own, other] = [await killed(25 * hour), await killed(25 * hour)];
    await removeOldTestDatabases({ ...setup, name: own });
    assert.deepEqual([(await namesOn(setup)).includes(own), (await namesOn(setup)).includes(other)], [true, false]);
  });
}
