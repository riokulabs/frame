// Nobody gives or takes more than they have, and one owner always stays (RFC 38 rules 12, 14 to 17 and 22, S-042.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asker } from "@unpublished/access";
import { birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { ana, asks, ben, change, desk, done, type Given, kim, no, ref, same, type Wanted } from "./support/members.ts";

const missing = [{ right: "ticket.create", fields: ["title", "reference", "team"].map(ref) }];

test(`${engine}: (S) RFC 38 rules 14 to 16: each no, and the first of two. Nothing is saved`, async (t) => {
  const { act, everything } = await desk(
    t,
    ...([
      [ana, ["reader"]],
      [ben, ["reader", "without-secret"]],
      [kim, ["reader"]],
      [idOf(4), ["core.owner"]],
      [idOf(5), ["core.owner"], "suspended"],
      [idOf(6), ["reader"], "suspended"],
      [idOf(7), ["former", "reader"]],
      [idOf(8), ["owner"]],
    ] as Given[]),
  );
  const before = await everything();
  const [owner, suspendedOwner, suspended, former] = [idOf(4), idOf(5), idOf(6), idOf(7)];
  const cases: readonly [Wanted, answer: object][] = [
    // Rule 14, also for what they have, and before rule 15.
    [[ana, "give", "reader-of-support", ana], no("access.own_roles")],
    [[ana, "take", "reader", ana], no("access.own_roles")],
    [[ana, "give", "core.owner", ana], no("access.own_roles")],
    // Rule 15: the role itself, and then every role of the member.
    [[ana, "give", "without-secret", kim], no("access.not_held", { missing })],
    [[ana, "take", "without-secret", ben], no("access.not_held", { missing })],
    // The names of what the others have stay out, because nobody asked for that role.
    [[ana, "give", "reader-of-support", ben], no("access.not_held")],
    [[ana, "take", "reader", ben], no("access.not_held")],
    [[ana, "take", "reader", owner], no("access.not_held")],
    // Whoever is an owner only by name is none.
    [[suspendedOwner, "give", "reader", kim], no("access.not_held")],
    [[suspendedOwner, "take", "core.owner", suspendedOwner], no("access.own_roles")],
    [[suspended, "give", "reader", kim], no("access.not_held")],
    [[idOf(404), "give", "reader", kim], no("access.not_held")],
    // A role that is gone could come back.
    [[ana, "take", "former", former], no("access.not_held")],
    [[ana, "give", "reader-of-support", former], no("access.not_held")],
    // Rule 16: a suspended owner does not count.
    [[owner, "take", "core.owner", owner], no("access.last_owner")],
  ];
  for (const [index, [wanted, answer]] of cases.entries()) {
    assert.deepEqual(await act(wanted), answer, `case ${index}`);
  }
  // A role of the app that is called owner gives no role. Above, it did not count as another owner either.
  const byOther = await act([idOf(8), "give", "reader", kim]);
  assert.equal("code" in byOther && byOther.code, "access.not_held");
  assert.deepEqual(await everything(), before);
  // What is allowed beside them.
  // Kim has nothing that this one lacks, so rule 17 answers for a role that Kim does not have, also for one that is gone.
  assert.deepEqual(await act([former, "take", "former", kim]), same);
  assert.deepEqual(await act([ana, "give", "reader-of-support", kim]), done);
  assert.deepEqual(await act([ana, "take", "reader", kim]), done);
  assert.deepEqual(await act([owner, "take", "former", former]), done);
  assert.deepEqual(await act([owner, "take", "core.owner", suspendedOwner]), done);
  assert.deepEqual(await act([owner, "give", "writer", owner]), done);
});

test(`${engine}: (S) a role in one workspace says nothing in another one with the same IDs`, async (t) => {
  const { add, act, everything } = await desk(t, [ana, ["reader"]], [ben, ["core.owner"]], [kim, []]);
  await add(birch, [
    [ana, ["core.owner"]],
    [ben, ["core.owner"]],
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
  assert.deepEqual(await act([ben, "take", "core.owner", ben]), no("access.last_owner"));
  assert.deepEqual(await act([ana, "give", "reader", kim]), done);
  const { sys_member, sys_member_role } = await inBirch();
  assert.deepEqual([sys_member, sys_member_role], [before, roles]);
});

test(`${engine}: RFC 38 rule 12: only a member in person, and only while the action runs`, async (t) => {
  const { inAction, database, everything } = await desk(t, [ana, ["core.owner"]], [ben, []]);
  const before = await everything();
  const wanted = { kind: "give", member: ben, role: "reader" } as const;
  await inAction(database, ana, "core.role.give", async (save) => {
    const askers: (Asker | undefined)[] = [
      { kind: "agent", agents: ["helper"], member: ana },
      { kind: "token", token: idOf(8), member: ana, scope: "everything" },
      { kind: "system", role: "core.owner" },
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
