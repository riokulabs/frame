// RFC 39 rules 20 to 22, 28 and 35: stopping a token.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { makeAccess } from "@unpublished/access";
import { allow, defineRole } from "@unpublished/contracts";
import { openDatabase, type Session } from "@unpublished/database";
import { principalsOf } from "../../src/roles/principals.ts";
import { makeSecret } from "../../src/tokens/secret.ts";
import { makeTokenStore, stopTokenWith } from "../../src/tokens/tokens.ts";
import { acme, begun, birch, catalog, commitId, model, now } from "../save/support/desk.ts";
import { everythingIn } from "../save/support/everything.ts";
import { provenIn } from "../save/support/proven.ts";
import { databaseFor, engine } from "../support/database.ts";
import { addToken, past, time } from "./support/add-token.ts";
import { fixedKeys } from "./support/fixed-keys.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [ana, ben, olga] = [uuid("a1"), uuid("b1"), uuid("c1")];
const [ofAna, ofOlga, ofBirch, ofNobody] = [uuid("a2"), uuid("c2"), uuid("b2"), uuid("d2")];
const key = new Uint8Array(32).fill(1);
const member = (id: string) => ({ kind: "member", member: id }) as const;
const notFound = { code: "data.not_found", message: "There is no such token.", fields: ["token"] };

const [any] = catalog;
assert.ok(any);
const stops = {
  ...any,
  name: "core.token.stop",
  owner: "core",
  source: "code",
  permissions: ["core.token.stop"],
} as const;
const reads = allow("ticket.read", { fields: ["title"] });
const outcome = makeAccess({
  ...{ model, catalog: [...catalog, stops], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
  own: Object.entries({
    agent: [reads],
    boss: [allow("ticket.close")],
    guard: [allow("core.token.stop"), reads],
  }).map(([name, grants]) => ({ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) })),
});
assert.ok(outcome.ok, JSON.stringify(outcome));
const stopToken = stopTokenWith(outcome.access);

interface People {
  readonly ana?: readonly string[];
  readonly ben?: readonly string[];
  readonly state?: string;
  readonly endsAt?: string;
}
/** Ana has a token with two secrets, as after a replacement. Olga is an owner with one, and Ben has none that counts. */
async function desk(t: TestContext, people: People = {}) {
  const { database, tables, options } = await databaseFor(t, model);
  const made = [makeSecret(acme, key), makeSecret(acme, key)] as const;
  const { state = "active", endsAt } = people;
  await database.transaction(acme, async (session) => {
    const secrets = made.map((one) => ({ made: one }));
    await addToken(session, { member: ana, id: ofAna, state, secrets, ...(endsAt === undefined ? {} : { endsAt }) });
    await addToken(session, { member: olga, id: ofOlga, secrets: [] });
    await addToken(session, { member: ben, id: uuid("b9"), stoppedAt: past, secrets: [] });
    const roles = { [ana]: people.ana ?? [], [ben]: people.ben ?? [], [olga]: ["owner"] };
    const rows = Object.entries(roles).flatMap(([id, names]) =>
      names.map((role) => ({ workspace_id: acme, member_id: id, role, given_by: null, given_at: time(past) })),
    );
    await session.run(session.build.insertInto("sys_member_role").values(rows));
  });
  await database.transaction(birch, (session) => addToken(session, { member: uuid("b3"), id: ofBirch, secrets: [] }));
  let commits = 0;
  const saveIn = (session: Session, by: string) => {
    commits += 1;
    const head = {
      id: commitId.replace(/^.{8}/, String(commits).padStart(8, "0")),
      action: "core.token.stop",
      member: by,
    };
    return begun(session, tables, { head, part: { name: "core.token.stop", by: member(by) } }).save;
  };
  const stop = (by: string, token: string, at = database) =>
    at.transaction(acme, async (session) => {
      const save = saveIn(session, by);
      await stopToken(save, member(by), token);
      await save.end([]);
    });
  const everything = () => everythingIn(database, tables);
  const secondServer = async () => {
    const other = await openDatabase(options);
    t.after(() => other.close());
    return other;
  };
  return { database, stop, saveIn, everything, secondServer, secrets: made.map(({ text }) => text) };
}
const rowIn = (all: Readonly<Record<string, readonly unknown[]>>, table: string, id: string) =>
  (all[table] as Record<string, unknown>[]).find((row) => row.id === id) ?? assert.fail(`No ${id} in ${table}`);

test(`${engine}: (S) RFC 39 rules 20, 21 and 35: a member stops their own without a right, and no secret of it counts`, async (t) => {
  const { database, stop, everything, secondServer, secrets } = await desk(t);
  const stores = [database, await secondServer()].map((one) => makeTokenStore(one, fixedKeys(key)));
  const answers = () => Promise.all(stores.flatMap((store) => secrets.map((secret) => store.whoAsks(secret))));
  assert.deepEqual(
    (await answers()).map((one) => "kind" in one),
    [true, true, true, true],
  );
  const before = await everything();
  await stop(ana, ofAna);
  assert.deepEqual(await answers(), Array(4).fill({ code: "auth.token_ended" }));

  const after = await everything();
  const stopped = rowIn(after, "sys_token", ofAna);
  const at = String(stopped.stopped_at);
  assert.deepEqual(stopped, { ...rowIn(before, "sys_token", ofAna), version: 2, stopped_at: at, stopped_by: ana });
  // The time is that of the database, and not the one with which the action began.
  assert.ok(at !== now && Math.abs(Date.parse(at) - Date.now()) < 60_000, at);
  const { version, updated_at, updated_by } = rowIn(after, "sys_member", ana);
  assert.deepEqual([version, updated_at, updated_by], [2, now, ana]);
  const entries = (provenIn(after).changes ?? []).map(({ record, collection, kind, values }) => ({
    ...{ record, collection, kind, values },
  }));
  const gone = { "core.tokens": [[{ id: ofAna, name: "shop" }], []] };
  assert.deepEqual(entries, [{ record: ana, collection: "core.col_member", kind: "update", values: gone }]);
});

test(`${engine}: RFC 39 rule 22: a second time it succeeds and changes nothing`, async (t) => {
  const { stop, everything } = await desk(t);
  await stop(ana, ofAna);
  const before = await everything();
  await stop(ana, ofAna);
  await stop(olga, ofAna);
  assert.deepEqual(await everything(), before);
});

test(`${engine}: RFC 39 rule 22: one that has ended is marked`, async (t) => {
  const { stop, everything } = await desk(t, { endsAt: past });
  await stop(ana, ofAna);
  const all = await everything();
  assert.equal(rowIn(all, "sys_token", ofAna).stopped_by, ana);
  assert.equal(provenIn(all).changes?.length, 1);
});

test(`${engine}: (S) RFC 39 rule 21: without the right, that of somebody else is like one that nobody has`, async (t) => {
  const { stop, everything } = await desk(t, { ben: ["agent"] });
  const before = await everything();
  for (const token of [ofAna, ofOlga, ofBirch, ofNobody]) {
    await assert.rejects(stop(ben, token), notFound, token);
  }
  // Also for an owner, whom the other workspace does not concern.
  await assert.rejects(stop(olga, ofBirch), notFound);
  assert.deepEqual(await everything(), before);
});

test(`${engine}: (S) RFC 39 rule 21: with the right, only that of a member all of whose roles they hold`, async (t) => {
  const outcomes: Record<string, string> = {};
  for (const role of ["agent", "guard", "boss", "owner", "gone"]) {
    const { stop, everything } = await desk(t, {
      ana: ["agent", role].filter((one, at, all) => all.indexOf(one) === at),
      ben: ["guard"],
    });
    const before = await everything();
    outcomes[role] = await stop(ben, ofAna).then(
      () => "stopped",
      ({ code }) => code,
    );
    const { stopped_by } = rowIn(await everything(), "sys_token", ofAna);
    assert.equal(stopped_by, outcomes[role] === "stopped" ? ben : null);
    if (outcomes[role] !== "stopped") {
      assert.deepEqual(await everything(), before);
    }
  }
  const no = "access.not_held";
  assert.deepEqual(outcomes, { agent: "stopped", guard: "stopped", boss: no, owner: no, gone: no });
});

test(`${engine}: RFC 39 rules 20 and 21: an owner stops that of anybody, also of a member who is suspended`, async (t) => {
  const { stop, everything } = await desk(t, { ana: ["owner", "boss", "gone"], state: "suspended" });
  await stop(olga, ofAna);
  const all = await everything();
  assert.equal(rowIn(all, "sys_token", ofAna).stopped_by, olga);
  assert.equal(rowIn(all, "sys_member", ana).state, "suspended");
});

test(`${engine}: (S) a member who is suspended stops none, not even their own`, async (t) => {
  const { stop, everything } = await desk(t, { ana: ["owner"], state: "suspended" });
  const before = await everything();
  await assert.rejects(stop(ana, ofAna), { code: "access.denied" });
  await assert.rejects(stop(ana, ofOlga), notFound);
  assert.deepEqual(await everything(), before);
});

test(`${engine}: RFC 39 rule 22: of two at the same moment one stops it, and there is one entry`, async (t) => {
  const { stop, everything, secondServer } = await desk(t);
  await Promise.all([stop(ana, ofAna), stop(olga, ofAna, await secondServer())]);
  const all = await everything();
  assert.equal(rowIn(all, "sys_token", ofAna).version, 2);
  assert.equal(rowIn(all, "sys_member", ana).version, 2);
  assert.equal(provenIn(all).changes?.length, 1);
});

test(`${engine}: RFC 39 rules 11 and 20: a request that began before is finished, and the next one has no rights`, async (t) => {
  const { database, stop, secondServer } = await desk(t, { ana: ["agent"] });
  const other = await secondServer();
  const asker = { kind: "token", token: ofAna, member: ana, scope: "everything" } as const;
  const roles = [{ kind: "member", member: ana, roles: ["agent"] }];
  await database.transaction(acme, async (session) => {
    assert.deepEqual(await principalsOf(session, asker), roles);
    await stop(olga, ofAna, other);
  });
  assert.deepEqual(await database.read(acme, (session) => principalsOf(session, asker)), []);
});

test(`${engine}: (S) RFC 39 rule 28: only for the member in person who began the action`, async (t) => {
  const { database, saveIn, everything } = await desk(t);
  const before = await everything();
  const agent = { kind: "agent", agents: ["helper"], member: ana } as const;
  const token = { kind: "token", token: ofAna, member: ana, scope: "everything" } as const;
  await database.transaction(acme, async (session) => {
    const save = saveIn(session, ana);
    for (const by of [agent, token, member(olga)]) {
      await assert.rejects(stopToken(save, by, ofAna), { name: "TypeError", message: /asks in person/ });
    }
    await save.end([]);
  });
  assert.deepEqual(await everything(), before);
});
