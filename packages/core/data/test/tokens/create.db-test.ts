// RFC 39 rules 1, 4, 12 to 15, 28 and 35: making a token.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { openDatabase, type Session } from "@unpublished/database";
import { makeSecret, readSecret } from "../../src/tokens/secret.ts";
import { makeTokenStore, type NewToken } from "../../src/tokens/tokens.ts";
import { acme, idOf, model } from "../find/support/desk.ts";
import { begun, commitId, model as helpdesk, now } from "../save/support/desk.ts";
import { everythingIn } from "../save/support/everything.ts";
import { provenIn } from "../save/support/proven.ts";
import { databaseFor, engine } from "../support/database.ts";
import { addToken, ana, future, past, time, token } from "./support/add-token.ts";
import { fixedKeys } from "./support/fixed-keys.ts";

const key = new Uint8Array(32).fill(1);

test(`${engine}: RFC 39 rule 1: the database takes every secret that is made, and knows it again`, async (t) => {
  // MariaDB takes no more than three of four IDs whose 16 bytes are all random.
  const { database } = await databaseFor(t, model);
  const made = Array.from({ length: 1000 }, () => makeSecret(acme, key));
  await database.transaction(acme, (session) => addToken(session, { secrets: made.map((one) => ({ made: one })) }));
  const { whoAsks } = makeTokenStore(database, fixedKeys(key));
  for (const { id: own, text } of made) {
    const asker = { kind: "token", token, member: ana, scope: "everything", secret: own };
    assert.deepEqual(await whoAsks(text), { kind: "token", asker, workspaceId: acme });
  }
});

const shop: NewToken = { name: "till", scope: "read", days: 90 };
const byAna = { kind: "member", member: ana } as const;
const tooMany = { code: "access.too_many_tokens" };

/** Ana has one token that is over, and `more` that are not. */
async function desk(t: TestContext, { state = "active", more = 0 } = {}) {
  const { database, tables, options } = await databaseFor(t, helpdesk);
  const other = await openDatabase(options);
  t.after(() => other.close(AbortSignal.timeout(2000)));
  await database.transaction(acme, (session) => addToken(session, { state, endsAt: past, secrets: [] }));
  const store = makeTokenStore(database, fixedKeys(key));
  let commits = 0;
  /** The IDs of each action are its own. */
  const beginIn = (session: Session) => {
    commits += 1;
    const head = {
      id: commitId.replace(/^.{8}/, String(commits).padStart(8, "0")),
      action: "core.token.create",
      member: ana,
    };
    return begun(session, tables, { head, part: { name: "core.token.create", by: byAna }, from: 1000 * commits });
  };
  /** `inside` runs once the token is there, in the same transaction. */
  const make = (given: Partial<NewToken> = {}, { on = database, inside = async () => {} } = {}) =>
    on.transaction(acme, async (session) => {
      const { save } = beginIn(session);
      const made = await store.create(save, byAna, { ...shop, ...given });
      await inside();
      await save.end([]);
      return made;
    });
  const add = (from: number, count: number, stoppedAt?: string) =>
    database.transaction(acme, async ({ build, run }) => {
      const rows = Array.from({ length: count }, (_, index) => ({
        ...{
          workspace_id: acme,
          id: idOf(from + index),
          version: 1,
          member_id: ana,
          name: "old",
          scope: "read",
          days: 9,
        },
        ...{ made_at: time(past), ends_at: time(future), stopped_at: time(stoppedAt), stopped_by: null },
      }));
      await run(build.insertInto("sys_token").values(rows));
    });
  if (more > 0) {
    await add(5000, more);
  }
  return { database, other, store, beginIn, make, add, everything: () => everythingIn(database, tables) };
}

test(`${engine}: RFC 39 rules 12 to 15 and 35: a token is saved with an entry at its member, and works at once`, async (t) => {
  const { store, make, everything } = await desk(t);
  const { secret, id, version, endsAt } = await make();
  const asker = { kind: "token", token: id, member: ana, scope: "read", secret: readSecret(secret, [key])?.id };
  assert.deepEqual(await store.whoAsks(secret), { kind: "token", asker, workspaceId: acme });
  const { sys_token, sys_token_secret, sys_member, changes } = provenIn(await everything());
  const saved = (sys_token as Record<string, unknown>[]).find((row) => row.id === id);
  const madeAt = String(saved?.made_at);
  const own = { workspace_id: acme, version: 1, member_id: ana };
  assert.deepEqual(saved, {
    ...{ ...own, id, name: "till", scope: "read", days: 90 },
    ...{ made_at: madeAt, ends_at: endsAt, stopped_at: null, stopped_by: null },
  });
  assert.equal(version, 1);
  // The time is that of the database, and not the one with which the action began.
  assert.ok(madeAt !== now && Math.abs(Date.parse(madeAt) - Date.now()) < 60_000, madeAt);
  assert.equal(Date.parse(endsAt) - Date.parse(madeAt), 7_776_000_000);
  const { id: secretId, hash, start } = readSecret(secret, [key]) ?? assert.fail("It is no secret.");
  assert.deepEqual(sys_token_secret, [
    {
      workspace_id: acme,
      id: secretId,
      token_id: id,
      hash,
      first: start,
      made_at: madeAt,
      ends_at: null,
      used_at: null,
    },
  ]);
  const [member] = sys_member as Record<string, unknown>[];
  assert.deepEqual([member?.version, member?.edit_version, member?.updated_at, member?.updated_by], [2, 1, now, ana]);
  const entries = (changes ?? []).map(({ record, collection, kind, version: at, part, values }) => ({
    ...{ record, collection, kind, at, part, values },
  }));
  assert.deepEqual(entries, [
    {
      ...{ record: ana, collection: "core.col_member", kind: "update", at: 2, part: 0 },
      values: { "core.tokens": [[], [{ id, name: "till" }]] },
    },
  ]);
});

test(`${engine}: RFC 39 rule 4: the secret stands in no table`, async (t) => {
  const { make, everything } = await desk(t);
  const { secret } = await make();
  const all = JSON.stringify(await everything());
  assert.ok(all.includes(secret.slice(0, 12)));
  // Not whole, and not the part that nobody can work out from its ID and the workspace.
  for (const part of [secret, secret.slice(4), secret.slice(48)]) {
    assert.ok(!all.includes(part));
  }
});

test(`${engine}: RFC 39 rule 12: a day has 24 hours`, async (t) => {
  const { make, everything } = await desk(t);
  const hours = new Map<unknown, number>();
  for (const days of [1, 365]) {
    const { id } = await make({ days });
    const row = ((await everything()).sys_token as Record<string, string>[]).find((one) => one.id === id);
    hours.set(days, (Date.parse(row?.ends_at ?? "") - Date.parse(row?.made_at ?? "")) / 3_600_000);
  }
  assert.deepEqual(
    [...hours],
    [
      [1, 24],
      [365, 8760],
    ],
  );
});

test(`${engine}: RFC 39 rule 15: the 51st is refused, and those that are over or stopped do not count`, async (t) => {
  const { make, add, everything } = await desk(t, { more: 49 });
  await add(6000, 3, past);
  await make();
  const before = await everything();
  await assert.rejects(make(), tooMany);
  assert.deepEqual(await everything(), before);
});

test(`${engine}: RFC 39 rule 15: of two at the same moment, one is the 50th and the other is refused`, async (t) => {
  const { make, other, everything } = await desk(t, { more: 49 });
  // The first one stays open until the second one waits for it, so the order is known.
  const late: Promise<unknown>[] = [];
  const inside = async () => {
    const second = make({}, { on: other }).then(
      () => "made",
      (error: { code?: string }) => error.code,
    );
    late.push(second);
    assert.equal(await Promise.race([second, sleep(250, "waits")]), "waits");
  };
  await make({}, { inside });
  assert.equal(await late[0], "access.too_many_tokens");
  assert.equal((await everything()).sys_token?.length, 51); // With the one that is over.
});

test(`${engine}: a member who is no longer active gets no token`, async (t) => {
  const { make, everything } = await desk(t, { state: "suspended" });
  const before = await everything();
  await assert.rejects(make(), { code: "access.denied" });
  assert.deepEqual(await everything(), before);
});

test(`${engine}: RFC 39 rules 28 and 35: only for a member in person, and only while the action runs`, async (t) => {
  const { database, store, beginIn, everything } = await desk(t);
  const before = await everything();
  const agent = { kind: "agent", agents: ["helper"], member: ana } as const;
  await database.transaction(acme, async (session) => {
    const { save } = beginIn(session);
    for (const by of [agent, { kind: "token", token, member: ana, scope: "everything" } as const]) {
      await assert.rejects(store.create(save, by, shop), { name: "TypeError", message: /asks in person/ });
    }
    // The history of this action names Ana.
    const byBen = { kind: "member", member: idOf(2) } as const;
    await assert.rejects(store.create(save, byBen, shop), { name: "TypeError", message: /only for themselves/ });
    await save.end([]);
    await assert.rejects(async () => store.create(save, byAna, shop), { name: "TypeError" });
    await assert.rejects(async () => store.create({ ...save }, byAna, shop), { name: "TypeError", message: /"begin"/ });
  });
  assert.deepEqual(await everything(), before);
});
