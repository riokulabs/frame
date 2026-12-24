// Two changes of roles in one workspace run one after another (RFC 38 rule 4, S-042.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "@unpublished/database";
import type { RoleChangeAnswer } from "../../src/roles/roles.ts";
import { acme, begun } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { ana, asks, ben, change, desk, done, isWaiting, kim, no, ref, type Wanted } from "./support/members.ts";

/** The first one has the lock, and ends only when the second one waits for it. */
async function oneAfterTheOther({ act, other }: Awaited<ReturnType<typeof desk>>, first: Wanted, second: Wanted) {
  const late: Promise<RoleChangeAnswer>[] = [];
  const inside = async () => {
    const call = act(second, { on: other });
    late.push(call);
    assert.equal(await isWaiting(call), true);
  };
  return [await act(first, { inside }), await late[0]];
}

test(`${engine}: (S) RFC 38 rules 4 and 16: of two owners who give up the role at once, one stays`, async (t) => {
  const app = await desk(t, [ana, ["owner"]], [ben, ["owner"]]);
  const outcome = await oneAfterTheOther(app, [ana, "take", "owner", ana], [ben, "take", "owner", ben]);
  assert.deepEqual(outcome, [done, no("access.last_owner")]);
  assert.deepEqual([await app.rolesOf(ana), await app.rolesOf(ben)], [[], ["owner"]]);
});

test(`${engine}: (S) RFC 38 rules 4 and 15: of two owners who take it from each other at once, one stays`, async (t) => {
  const app = await desk(t, [ana, ["owner"]], [ben, ["owner"]]);
  const [first, second] = await oneAfterTheOther(app, [ana, "take", "owner", ben], [ben, "take", "owner", ana]);
  // The names of the rights are those of an owner.
  assert.deepEqual([first, second?.ok === false && second.code], [done, "access.not_held"]);
  assert.deepEqual([await app.rolesOf(ana), await app.rolesOf(ben)], [["owner"], []]);
});

test(`${engine}: (S) RFC 38 rule 16: without a fixed order, one owner is left each time`, async (t) => {
  const app = await desk(t, [ana, ["owner"]], [ben, ["owner"]]);
  for (let time = 0; time < 10; time += 1) {
    const isEach = time % 2 === 0;
    await Promise.all([
      app.act([ana, "take", "owner", isEach ? ana : ben]),
      app.act([ben, "take", "owner", isEach ? ben : ana], { on: app.other }),
    ]);
    const owners = [await app.rolesOf(ana), await app.rolesOf(ben)].map((roles) => roles.includes("owner"));
    assert.equal(owners.filter(Boolean).length, 1, `time ${time}`);
    const stays = owners[0] ? ana : ben;
    assert.deepEqual(await app.act([stays, "give", "owner", stays === ana ? ben : ana]), done);
  }
});

test(`${engine}: (S) RFC 38 rule 15: whoever loses their role while they wait for the lock gives nothing`, async (t) => {
  const app = await desk(t, [ana, ["owner"]], [ben, ["writer"]], [kim, []]);
  const outcome = await oneAfterTheOther(app, [ana, "take", "writer", ben], [ben, "give", "reader", kim]);
  assert.deepEqual(outcome, [
    done,
    no("access.not_held", {
      missing: [
        {
          right: "ticket.read",
          fields: ["title", "priority", "reference", "team", "secret", "status", "customer"].map(ref),
        },
      ],
    }),
  ]);
  assert.deepEqual(await app.rolesOf(kim), []);
});

test(`${engine}: RFC 38 rule 4: the first change of a workspace, twice at once: both succeed`, async (t) => {
  const { act, other, everything } = await desk(t, [ana, ["owner"]], [ben, []], [kim, []]);
  assert.equal((await everything())["sys_access"], undefined);
  const both = [act([ana, "give", "reader", ben]), act([ana, "give", "reader", kim], { on: other })];
  assert.deepEqual(await Promise.all(both), [done, done]);
  assert.deepEqual((await everything())["sys_access"], [{ workspace_id: acme, version: 2 }]);
});

test(`${engine}: RFC 38 rule 4: the number of the workspace is locked first, then the member, and then the roles are read`, async (t) => {
  const { database, tables } = await desk(t, [ana, ["owner"]], [ben, []]);
  const steps: string[] = [];
  const tableIn = (statement: { compile(): { sql: string } }) =>
    /(?:update|insert into|from) ["`](\w+)["`]/.exec(statement.compile().sql)?.[1] ?? "";
  await database.transaction(acme, async (session) => {
    const watched: Session = {
      ...session,
      run: (statement) => {
        steps.push(`change ${tableIn(statement as never)}`);
        return session.run(statement);
      },
      rows: (statement, shape) => {
        steps.push(`read ${tableIn(statement as never)}`);
        return session.rows(statement, shape);
      },
      lock: (table, ids) => {
        steps.push(`lock ${table}`);
        return session.lock(table, ids);
      },
    };
    const { save } = begun(watched, tables, {
      ...{ head: { member: ana }, part: { name: "core.role.give", by: asks(ana) } },
    });
    assert.deepEqual(await change(save, { kind: "give", member: ben, role: "reader", by: asks(ana) }), done);
    await save.end([]);
  });
  assert.deepEqual(steps.slice(0, 6), [
    ...["change sys_access", "change sys_access", "lock sys_member"],
    ...["read sys_member", "read sys_member", "read sys_member"],
  ]);
});
