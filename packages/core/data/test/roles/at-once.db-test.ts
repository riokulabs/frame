// Two changes of roles in one workspace run one after another (RFC 38 rule 4, S-042.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoleChangeAnswer } from "../../src/roles/roles.ts";
import { engine } from "../support/database.ts";
import { ana, ben, desk, done, isWaiting, kim, no, ref, type Wanted } from "./support/members.ts";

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
  const app = await desk(t, [ana, ["core.owner"]], [ben, ["core.owner"]]);
  const outcome = await oneAfterTheOther(app, [ana, "take", "core.owner", ana], [ben, "take", "core.owner", ben]);
  assert.deepEqual(outcome, [done, no("access.last_owner")]);
  assert.deepEqual([await app.rolesOf(ana), await app.rolesOf(ben)], [[], ["core.owner"]]);
});

test(`${engine}: (S) RFC 38 rule 15: whoever loses their role while they wait for the lock gives nothing`, async (t) => {
  const app = await desk(t, [ana, ["core.owner"]], [ben, ["writer"]], [kim, []]);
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
