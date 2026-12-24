// Nobody gives or takes more than they have, and one owner always stays (RFC 38 rules 12, 14 to 17 and 22, S-042.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asker } from "@unpublished/access";
import { mayLeave } from "../../src/roles/roles.ts";
import { acme, birch, idOf, now } from "../save/support/desk.ts";
import { provenIn } from "../save/support/proven.ts";
import { engine } from "../support/database.ts";
import {
  ana,
  asks,
  ben,
  change,
  desk,
  done,
  type Given,
  isWaiting,
  kim,
  no,
  ref,
  same,
  type Wanted,
} from "./support/members.ts";

test(`${engine}: S-042.1, RFC 38 rule 22: a role is given and taken, with one entry each at its member`, async (t) => {
  const { act, everything } = await desk(t, [ana, ["owner"]], [ben, []]);
  assert.deepEqual(await act([ana, "give", "writer", ben]), done);
  const given = provenIn(await everything());
  const of = (all: Readonly<Record<string, readonly unknown[] | undefined>>, table: string, key: string) =>
    (all[table] as readonly Record<string, unknown>[] | undefined)?.find((row) => row[key] === ben);
  assert.deepEqual(of(given, "sys_member_role", "member_id"), {
    ...{ workspace_id: acme, member_id: ben, role: "writer", given_by: ana, given_at: now },
  });
  const member = of(given, "sys_member", "id");
  assert.deepEqual([member?.["version"], member?.["edit_version"], member?.["updated_by"]], [2, 1, ana]);
  assert.deepEqual(await act([ana, "take", "writer", ben]), done);
  const after = provenIn(await everything());
  assert.equal(of(after, "sys_member_role", "member_id"), undefined);
  const entries = (after["changes"] as Record<string, unknown>[]).map(({ record, kind, version, values }) => ({
    ...{ record, kind, version, values },
  }));
  assert.deepEqual(entries, [
    { record: ben, kind: "update", version: 2, values: { "core.roles": [[], ["writer"]] } },
    { record: ben, kind: "update", version: 3, values: { "core.roles": [["writer"], []] } },
  ]);
});

test(`${engine}: RFC 38 rule 17: what is so already succeeds, without an entry or a new version`, async (t) => {
  const { act, everything } = await desk(t, [ana, ["owner"]], [ben, ["writer"]]);
  await act([ana, "take", "reader", ben]); // So the workspace has its number.
  const { sys_access: _, ...before } = await everything();
  assert.deepEqual(await act([ana, "give", "writer", ben]), same);
  assert.deepEqual(await act([ana, "take", "reader", ben]), same);
  const { sys_access: __, ...after } = await everything();
  assert.deepEqual(after, before);
});

const missing = [{ right: "ticket.create", fields: ["title", "reference", "team"].map(ref) }];

test(`${engine}: (S) RFC 38 rules 14 to 16: each no, and the first of two. Nothing is saved`, async (t) => {
  const { act, everything } = await desk(
    t,
    ...([
      [ana, ["reader"]],
      [ben, ["reader", "without-secret"]],
      [kim, ["reader"]],
      [idOf(4), ["owner"]],
      [idOf(5), ["owner"], "suspended"],
      [idOf(6), ["reader"], "suspended"],
      [idOf(7), ["former", "reader"]],
    ] as Given[]),
  );
  const before = await everything();
  const [owner, suspendedOwner, suspended, former] = [idOf(4), idOf(5), idOf(6), idOf(7)];
  const cases: readonly [Wanted, answer: object][] = [
    // Rule 14, also for what they have, and before rule 15.
    [[ana, "give", "reader-of-support", ana], no("access.own_roles")],
    [[ana, "take", "reader", ana], no("access.own_roles")],
    [[ana, "give", "owner", ana], no("access.own_roles")],
    // Rule 15: the role itself, and then every role of the member.
    [[ana, "give", "without-secret", kim], no("access.not_held", { missing })],
    [[ana, "take", "without-secret", ben], no("access.not_held", { missing })],
    // The names of what the others have stay out, because nobody asked for that role.
    [[ana, "give", "reader-of-support", ben], no("access.not_held")],
    [[ana, "take", "reader", ben], no("access.not_held")],
    [[ana, "take", "reader", owner], no("access.not_held")],
    // Whoever is an owner only by name is none.
    [[suspendedOwner, "give", "reader", kim], no("access.not_held")],
    [[suspendedOwner, "take", "owner", suspendedOwner], no("access.own_roles")],
    [[suspended, "give", "reader", kim], no("access.not_held")],
    [[idOf(404), "give", "reader", kim], no("access.not_held")],
    // A role that is gone could come back.
    [[ana, "take", "former", former], no("access.not_held")],
    [[ana, "give", "reader-of-support", former], no("access.not_held")],
    // Rule 16: a suspended owner does not count.
    [[owner, "take", "owner", owner], no("access.last_owner")],
  ];
  for (const [index, [wanted, answer]] of cases.entries()) {
    assert.deepEqual(await act(wanted), answer, `case ${index}`);
  }
  assert.deepEqual(await everything(), before);
  // What is allowed beside them.
  // Kim has nothing that this one lacks, so rule 17 answers for a role that Kim does not have, also for one that is gone.
  assert.deepEqual(await act([former, "take", "former", kim]), same);
  assert.deepEqual(await act([ana, "give", "reader-of-support", kim]), done);
  assert.deepEqual(await act([ana, "take", "reader", kim]), done);
  assert.deepEqual(await act([owner, "take", "former", former]), done);
  assert.deepEqual(await act([owner, "take", "owner", suspendedOwner]), done);
  assert.deepEqual(await act([owner, "give", "writer", owner]), done);
});

test(`${engine}: (S) a role in one workspace says nothing in another one with the same IDs`, async (t) => {
  const { add, act, everything } = await desk(t, [ana, ["reader"]], [ben, ["owner"]], [kim, []]);
  await add(birch, [
    [ana, ["owner"]],
    [ben, ["owner"]],
    [kim, ["writer"]],
  ]);
  const inBirch = async () =>
    Object.fromEntries(
      Object.entries(await everything()).map(([name, rows]) => [
        name,
        (rows as Record<string, unknown>[]).filter(({ workspace_id }) => workspace_id === birch),
      ]),
    );
  const { sys_member: before, sys_member_role: roles } = await inBirch();
  assert.deepEqual(await act([ana, "give", "without-secret", kim]), no("access.not_held", { missing }));
  // The owner of Birch does not count, and what Kim has there does not stand in the way.
  assert.deepEqual(await act([ben, "take", "owner", ben]), no("access.last_owner"));
  assert.deepEqual(await act([ana, "give", "reader", kim]), done);
  const { sys_member, sys_member_role } = await inBirch();
  assert.deepEqual([sys_member, sys_member_role], [before, roles]);
});

test(`${engine}: RFC 38 rule 16: only the last active owner may not leave, and changes of roles wait for the answer`, async (t) => {
  const app = await desk(t, [ana, ["owner"]], [ben, ["owner"], "suspended"], [kim, ["reader"]]);
  const leaves = (member: string) => app.inAction(app.database, ana, "core.test", (save) => mayLeave(save, member));
  assert.deepEqual([await leaves(ana), await leaves(ben), await leaves(kim)], [false, true, true]);
  assert.deepEqual(await app.act([ana, "give", "owner", kim]), done);
  assert.deepEqual([await leaves(ana), await leaves(kim)], [true, true]);
  const late: Promise<unknown>[] = [];
  await app.inAction(app.database, ana, "core.test", async (save) => {
    await mayLeave(save, ana);
    late.push(app.act([ana, "take", "owner", kim], { on: app.other }));
    assert.equal(await isWaiting(late[0] ?? assert.fail()), true);
  });
  assert.deepEqual(await late[0], done);
});

test(`${engine}: RFC 38 rule 12: only a member in person, and only while the action runs`, async (t) => {
  const { inAction, database, everything } = await desk(t, [ana, ["owner"]], [ben, []]);
  const before = await everything();
  const wanted = { kind: "give", member: ben, role: "reader" } as const;
  await inAction(database, ana, "core.role.give", async (save) => {
    const askers: (Asker | undefined)[] = [
      { kind: "agent", agents: ["helper"], member: ana },
      { kind: "token", token: idOf(8), member: ana, scope: "everything" },
      { kind: "system", role: "owner" },
      asks(ben), // The history of this action names Ana.
      undefined,
    ];
    for (const by of askers) {
      await assert.rejects(change(save, { ...wanted, ...(by && { by }) }), { name: "TypeError", message: /in person/ });
    }
    await save.end([]);
    await assert.rejects(async () => change(save, { ...wanted, by: asks(ana) }), { name: "TypeError" });
    await assert.rejects(async () => change({ ...save }, { ...wanted, by: asks(ana) }), { message: /"begin"/ });
    // The action ends a second time below, which would be a fault of its own.
    throw new Error("undo");
  }).catch((error: Error) => assert.equal(error.message, "undo"));
  assert.deepEqual(await everything(), before);
});
