// Another key for the seals of tokens, on a real server: when it seals, and when the older ones end.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openDatabase } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { openTokenKeys, tokenKeysOf } from "../../src/tokens/tokens.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf } from "../support/history.ts";
import { askServer } from "../support/tables-on-server.ts";

const day = 86_400_000;

async function open(t: TestContext, engine: Engine) {
  const closing: (() => Promise<void>)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((close) => close())));
  const options = await emptyDatabase(t, engine);
  const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
  assert.ok((await expand({ database: options, history })).ok);
  const keys = await openTokenKeys(options);
  closing.push(keys.close);
  const database = await openDatabase({ ...options, max: 1 });
  closing.push(() => database.close());
  /** By their IDs, the newest first, with a mark for the one that seals. */
  const counting = async () =>
    (await tokenKeysOf(database, true)).map(({ id, canSeal }) => (canSeal ? `${id} seals` : id));
  const ends = async () =>
    (await askServer(options, "SELECT id, ends_at FROM sys_token_key ORDER BY made_at, id")).map((row) => ({
      id: String(row["id"]),
      endsAt: row["ends_at"] === null ? undefined : String(row["ends_at"]),
    }));
  return { options, keys, counting, ends };
}

for (const engine of engines) {
  test(`${engine}: (S) a new key seals after a minute, the old one goes on for 373 days, and no later key moves that end`, async (t) => {
    const { keys, counting, ends } = await open(t, engine);
    const [first = assert.fail("no first key")] = await ends();
    const before = Date.now();
    const second = (await keys.add("later")) ?? assert.fail("no second key");
    const near = (time: string, wanted: number) => assert.ok(Math.abs(Date.parse(time) - wanted) < 10_000, time);
    near(second.sealsAt, before + 60_000);
    near(second.oldEndsAt, before + 373 * day);
    assert.deepEqual(await counting(), [second.id, `${first.id} seals`]);
    const [{ endsAt } = assert.fail()] = await ends();

    // Two at the same moment, right after it: the first key still ends when it was told to, and only one has no end.
    const both = await Promise.all([keys.add("later"), keys.add("later")]);
    const now = await ends();
    assert.equal(now.length, 4);
    assert.deepEqual(now[0], { id: first.id, endsAt });
    assert.deepEqual(
      now.filter((one) => one.endsAt === undefined).map(({ id }) => both.some((made) => made?.id === id)),
      [true],
    );
    assert.equal((await counting()).at(-1), `${first.id} seals`);
  });
}
