// What a stopped test process left is removed at once, by the mark that it was given (RFC 33 rule 5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { removeTestDatabasesOf } from "../src/test-database.ts";
import { engines } from "./support/empty-database.ts";
import { namesOn, prepare } from "./support/left-behind.ts";

const mark = "0a1b2c3d";
const table = "CREATE TABLE sys_test (made_at timestamp NULL)";

for (const engine of engines) {
  test(`${engine}: (S) RFC 33 rule 5: only the databases with this mark are removed`, async (t) => {
    const { setup, marked, killed, strange } = await prepare(t, engine);
    for (const name of [await marked(mark), await marked(mark)]) {
      assert.match(name, /^check_0a1b2c3d[0-9a-f]{8}$/);
    }
    const others = [
      await marked("0a1b2c3e"),
      await killed(1), // Without a mark.
      await strange("check_0a1b2c3d00000001"), // It never got its table.
      await strange("checkX0a1b2c3d00000002", table),
      await strange("check_0a1b2c3d0000003", table),
      await strange("check_0a1b2c3d000000004", table),
      await strange("check_0a1b2c3d0000000g", table),
      await strange("my_check_0a1b2c3d00000005", table),
    ];
    await removeTestDatabasesOf(setup, mark);
    assert.deepEqual((await namesOn(setup)).toSorted(), others.toSorted());
  });

  test(`${engine}: (S) RFC 33 rule 5: the database of the setup stays, also with this mark`, async (t) => {
    const { setup, marked } = await prepare(t, engine);
    const own = await marked(mark);
    await removeTestDatabasesOf({ ...setup, name: own }, mark);
    assert.deepEqual(await namesOn(setup), [own]);
  });
}
