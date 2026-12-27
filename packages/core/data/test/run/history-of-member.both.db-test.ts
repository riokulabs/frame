// What happened to a member: the name for whoever may read it, and roles and tokens only for some (RFC 38 rule 23, RFC 39
// rule 36, RFC 25 rules 56 and 58).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, type HistoryPage, type RuleFunction } from "@unpublished/contracts";
import { stored } from "@unpublished/database";
import { coreMember, type Model } from "@unpublished/schema";
import { writeAddedMember } from "../../src/history/history.ts";
import { makeRecordStore } from "../../src/run/run.ts";
import { changeMember, ofCore } from "../../src/save/save.ts";
import { acme, anaId, birch, idOf } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const model: Model = { format: 1, hash: `sha256:${"0".repeat(64)}`, collections: [], core: [coreMember] };
const [tom, theirs, nobody, token] = [idOf(1), idOf(2), idOf(3), idOf(4)];
const now = "2026-12-26T12:00:00.000Z";
const daysAgo = (days: number) => new Date(Date.parse(now) - days * 86_400_000).toISOString();
const isMe: RuleFunction = ({ record, principal }) => record.id.eq(principal.member);
const members = allow("core.member.read");
const roles = {
  reader: [members],
  "sees-roles": [members, allow("core.role.list")],
  "sees-tokens": [members, allow("core.token.list")],
  "without-names": [allow("core.member.read", { fields: [] }), allow("core.role.list")],
  "sees-roles-now": [allow("core.member.read", { where: isMe }), allow("core.role.list")],
  self: [allow("core.member.read", { where: isMe, history: true })],
  lists: [allow("core.role.list")],
};
type Role = keyof typeof roles;
const as = (member: string, ...names: Role[]): Principal => ({ kind: "member", member, roles: names });

/** Ana joined with a role, got a token and another role, lost the first one, and her name was changed. */
async function desk(t: TestContext, more: object = {}, joinedDaysAgo = 0) {
  const { database, tables } = await databaseFor(t, model);
  const outcome = makeAccess({
    ...{ model, catalog: [], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries({
      ...Object.fromEntries(Object.entries(roles).map(([name, grants]) => [name, defineRole(name, { grants })])),
      ...more,
    }).map(([name, value]) => ({ file: `access/${name}.ts`, name, value })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const store = makeRecordStore(database, {
    model,
    tables,
    access: outcome.access,
    catalog: [],
    now: () => new Date(now),
  });
  let commits = 100;
  const join = (id: string, own: { name?: string; roles: string[] }, workspace = acme) =>
    database.transaction(workspace, async (session) => {
      const at = stored("datetime", daysAgo(joinedDaysAgo));
      await session.run(
        session.build.insertInto("sys_member").values({
          ...{ workspace_id: workspace, id, version: 1, edit_version: 1, created_at: at, updated_at: at },
          ...{ user_id: null, kind: "person", state: "active", name: own.name ?? null },
        }),
      );
      const commit = idOf(++commits);
      await writeAddedMember(session, { id, ...own, now: daysAgo(joinedDaysAgo), commit, cause: "command" });
    });
  let version = 1;
  const change = (action: string, what: Parameters<typeof changeMember>[2]) =>
    store.attempt(
      acme,
      async (attempt) => {
        const head = {
          id: idOf(++commits),
          now,
          newId: () => assert.fail(),
          action,
          cause: "request",
          caller: "m",
        } as const;
        const save = attempt.begin(head);
        save.part({ name: action, by: { kind: "member", member: tom } }, []);
        await ofCore(save).during(() => changeMember(ofCore(save), { id: anaId, version: version++ }, what));
        await save.end([]);
      },
      AbortSignal.timeout(5000),
    );
  await join(anaId, { name: "Ana", roles: ["marked-first"] });
  await join(theirs, { name: "Zoe", roles: [] }, birch);
  const look = (who: readonly Principal[], options = {}, id = anaId) =>
    store
      .read(
        acme,
        async () => who,
        undefined,
      )("core.member")
      .history(id, options);
  return { join, change, look };
}
const shown = ({ entries }: HistoryPage) =>
  entries.map(({ version, action, other, kept, fields }) => [
    ...[version, action],
    ...(other ? ["other"] : []),
    ...(kept ? [] : ["not kept"]),
    ...fields.map((one) => ("old" in one ? `${one.field}: ${JSON.stringify([one.old, one.new])}` : one.field)),
  ]);
const named = 'name: [null,"Ana"]';
const joined = [1, "core.role.give", named, 'core.roles: [[],["marked-first"]]'];
const gotRole = [2, "core.role.give", 'core.roles: [[],["marked-second"]]'];
const gotToken = [3, "core.token.create", `core.tokens: [[],[{"id":"${token}","name":"marked token"}]]`];
const lostRole = [4, "core.role.take", 'core.roles: [["marked-first"],[]]'];

async function withPast(t: TestContext, more: object = {}) {
  const own = await desk(t, more);
  await own.change("core.role.give", { field: "roles", added: ["marked-second"] });
  await own.change("core.token.create", { field: "tokens", added: [{ id: token, name: "marked token" }] });
  await own.change("core.role.take", { field: "roles", removed: ["marked-first"] });
  return own;
}

test(`${engine}: (S) roles and tokens are for whoever may list them and for the member, and for others nothing is said`, async (t) => {
  const { look } = await withPast(t);
  assert.deepEqual(shown(await look([as(tom, "sees-roles")])), [lostRole, gotRole, joined]);
  assert.deepEqual(shown(await look([as(tom, "sees-tokens")])), [gotToken, joined.slice(0, 3)]);
  assert.deepEqual(shown(await look([as(anaId, "self")])), [lostRole, gotToken, gotRole, joined]);
  const blind = await look([as(tom, "reader")]);
  assert.deepEqual(shown(blind), [joined.slice(0, 3)]);
  assert.doesNotMatch(JSON.stringify(blind), /marked|core\.roles|core\.tokens|other/u);
  // The name goes by the fields of the right to read, and the roles by their own right.
  assert.deepEqual(shown(await look([as(tom, "without-names")])), [
    lostRole,
    gotRole,
    [1, "core.role.give", joined[3]],
  ]);
  // As many as fit are shown, and what is behind them is not told.
  assert.deepEqual([blind.more, (await look([as(tom, "reader")], { limit: 1 })).more], [false, false]);
  assert.equal((await look([as(tom, "sees-roles")], { limit: 1 })).more, true);
});

test(`${engine}: (S) nobody who acts for a member is the member, and of several each has to be allowed`, async (t) => {
  const { look } = await withPast(t);
  const [none, all] = [[joined.slice(0, 3)], [lostRole, gotRole, joined]];
  const agent: Principal = {
    ...{ kind: "agent", chain: [{ roles: ["reader"] }] },
    actsFor: { member: anaId, roles: ["reader"] },
  };
  for (const [what, who, expected] of [
    ["an agent of the member", [agent], none],
    ["a role of its own", [{ kind: "system", roles: ["reader"] }], none],
    ["the member, and somebody who may see all", [as(anaId, "reader"), as(tom, "sees-roles")], none],
    ["two who may see all", [as(tom, "sees-roles"), as(theirs, "sees-roles")], all],
  ] as const) {
    assert.deepEqual(shown(await look(who)), expected, what);
  }
});

test(`${engine}: (S) without the right to the past of the member, the right to roles opens nothing`, async (t) => {
  const { look } = await withPast(t);
  const denied = { code: "access.denied" };
  await assert.rejects(look([as(anaId, "sees-roles-now")]), denied);
  const missing = { code: "data.not_found", message: "There is no such record, or you may not see it." };
  for (const [who, id] of [
    [[as(tom, "lists")], anaId],
    [[as(tom, "sees-roles-now")], anaId],
    [[as(tom, "self")], anaId],
    [[], anaId],
    [[as(tom, "sees-roles")], theirs],
    [[as(tom, "sees-roles")], nobody],
  ] as const) {
    await assert.rejects(look(who, {}, id), missing);
  }
  const rule = { must: ({ record }: never) => isAnybody(record), message: "Nobody" } as never;
  const closed = await desk(t, { closed: defineRestriction("core.member.read", rule) });
  await assert.rejects(closed.look([as(anaId, "self")]), denied);
});
const isAnybody = (record: { readonly id: { isSet(): unknown } }) => record.id.isSet();

test(`${engine}: (S) joining looks the same with a role and without, also once the values are gone`, async (t) => {
  const { join, look } = await desk(t, {}, 91);
  await join(tom, { roles: [] });
  const [ana] = (await look([as(theirs, "reader")])).entries;
  const [other] = (await look([as(theirs, "reader")], {}, tom)).entries;
  // Ana has a name, and what is hidden from the reader does not count for what was kept.
  assert.deepEqual([ana?.kept, ana?.fields], [false, [{ field: "name" }]]);
  assert.deepEqual([other?.kept, other?.fields, other && "other" in other], [true, [], false]);
  await join(nobody, { roles: ["marked"] });
  const [withRole] = (await look([as(theirs, "reader")], {}, nobody)).entries;
  assert.deepEqual(withRole, other);
  const seen = await look([as(theirs, "sees-roles")], {}, nobody);
  assert.deepEqual(shown(seen), [[1, "core.role.give", "not kept", "core.roles"]]);
});
