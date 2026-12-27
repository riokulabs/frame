// Who may bring a deleted record back, and what the others hear.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { DataError } from "../../src/error.ts";
import { actingFor } from "../delete/support/acting.ts";
import { later } from "../delete/support/deleting.ts";
import { link, modelOf, state, text } from "../delete/support/models.ts";
import { acme, anaId, birch, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const model = modelOf({
  team: [text("name")],
  ticket: [text("title"), link("team", "team", "unlink"), state("status")],
  task: [text("title"), link("ticket", "ticket", "cascade", true)],
});
const named = ({ record }: { record: { title: { eq(value: string): unknown } } }) => record.title.eq("a");
const role = (name: string, grants: ReturnType<typeof allow>[]) => ({ [name]: defineRole(name, { grants }) });
const rights = model.collections.flatMap(({ name }) =>
  ["read", "update", "delete", "restore"].map((verb) => `${name}.${verb}`),
);
const own = {
  ...role(
    "all",
    rights.map((right) => allow(right)),
  ),
  // Sees the tickets that are called a.
  ...role("reader", [allow("ticket.read", { fields: ["title"], where: named as never })]),
  ...role("restorer", [
    ...[
      allow("ticket.read", { fields: ["title"], where: named as never }),
      allow("ticket.restore"),
      allow("task.restore"),
    ],
  ]),
  ...role("without-tasks", [allow("ticket.read"), allow("ticket.restore")]),
  // Where a ticket belongs to a team, only that decides.
  ...role("of-blue", [
    allow("ticket.read"),
    allow("ticket.restore", { where: ({ record }) => record.team.name.eq("Blue") }),
    allow("task.restore"),
  ]),
  ...role("blind", [allow("ticket.read", { fields: ["title"] }), allow("ticket.restore"), allow("task.restore")]),
  ...role("teams", [allow("team.read"), allow("team.restore")]),
  kept: defineRestriction("task.restore", {
    ...{ must: ({ record }) => record.title.ne("gone"), message: "A task that is called gone stays away." },
  }),
};
type Heard = readonly [code: string, message: string, fields: readonly string[]];
const all = [member("all")];
const denied: Heard = ["access.denied", "You may not do this.", []];

async function deskFor(...given: Parameters<typeof actingFor>) {
  const desk = await actingFor(...given);
  const { act, restore, rows, others } = desk;
  return {
    ...desk,
    remove: (collection: string, id: string) => act(all, `${collection}.delete`, (data) => data(collection).delete(id)),
    /** The refusal as a whole, and nothing changed. */
    async refused(who: readonly Principal[], collection: string, id: string, clock?: string): Promise<Heard> {
      const before = await rows(acme);
      const error: unknown = await restore(who, collection, id, clock).then(
        () => assert.fail("It came back."),
        (one) => one,
      );
      assert.ok(error instanceof DataError, String(error));
      assert.deepEqual(await rows(acme), before);
      assert.ok(!error.message.includes(id));
      return [error.code, error.message, error.fields];
    },
    /** What no action can do. */
    inTrash: (id: string, values: object) =>
      others.transaction(acme, ({ build, run }) =>
        run(build.updateTable("sys_trash").set(values).where("workspace_id", "=", acme).where("record", "=", id)),
      ),
  };
}

test(`${engine}: (S) S-049.3: whoever may not see it hears the same as for an ID that nobody has`, async (t) => {
  const { add, remove, refused, inTrash, restore } = await deskFor(t, { model, own });
  const [hidden, old, odd, newer, shown, there, theirs] = [1, 2, 3, 4, 5, 6, 7].map(idOf) as [
    ...[string, string, string, string, string, string, string],
  ];
  const ticket = (id: string, title: string, status = "st_open") => ({
    collection: "ticket",
    id,
    values: { title, status },
  });
  await add(acme, [
    ...[ticket(hidden, "b"), ticket(old, "b"), ticket(odd, "b"), ticket(newer, "b")],
    ...[ticket(shown, "a"), ticket(there, "a")],
  ]);
  await add(birch, [ticket(theirs, "a")]);
  for (const id of [hidden, old, odd, newer, shown]) {
    await remove("ticket", id);
  }
  await inTrash(old, { at: "2026-11-01 00:00:00" });
  await inTrash(odd, {
    values: JSON.stringify({ "app.fld_title": "b", "app.fld_team": null, "app.fld_status": "st_far" }),
  });
  await inTrash(newer, { form: 2 });
  const nobodys = await refused([member("restorer")], "ticket", idOf(99));
  assert.equal(nobodys[0], "data.not_found");
  for (const id of [hidden, old, odd, newer, there, theirs, "no ID"]) {
    assert.deepEqual(await refused([member("restorer")], "ticket", id), nobodys, id);
    // Whoever has no right to restore any ticket hears that, and nothing else.
    assert.deepEqual(await refused([member("reader")], "ticket", id), denied, id);
  }
  // It is a ticket, and no task.
  assert.deepEqual(await refused(all, "task", shown), nobodys);
  // Only whoever may restore it hears what is wrong.
  assert.equal((await refused(all, "ticket", odd))[0], "migration.unknown_state");
  assert.equal((await refused(all, "ticket", newer))[0], "migration.release_too_old");
  const days = (ms: number) => new Date(Date.parse(later) + 30 * 24 * 60 * 60 * 1000 + ms).toISOString();
  assert.deepEqual(await refused(all, "ticket", shown, days(1)), nobodys);
  assert.equal(await restore([member("restorer")], "ticket", shown, days(0)), 3);
});

test(`${engine}: (S) S-049.3: restoring opens nothing that one could not open by a change`, async (t) => {
  const { add, remove, refused, restore, rows } = await deskFor(t, { model, own });
  const [blue, red, first, second, bare] = [1, 2, 3, 4, 5].map(idOf) as [string, string, string, string, string];
  const status = "st_open";
  await add(acme, [
    ...[
      { collection: "team", id: blue, values: { name: "Blue" } },
      { collection: "team", id: red, values: { name: "Red" } },
    ],
    { collection: "ticket", id: first, values: { title: "a", team: blue, status } },
    { collection: "ticket", id: second, values: { title: "a", team: red, status } },
    { collection: "ticket", id: bare, values: { title: "a", team: blue, status } },
    { collection: "task", id: idOf(11), values: { title: "a", ticket: first } },
    { collection: "task", id: idOf(12), values: { title: "gone", ticket: second } },
  ]);
  await remove("ticket", first);
  await remove("ticket", second);
  const noTasks: Heard = ["access.denied", "This can restore records of task too, and you may not restore these.", []];
  assert.deepEqual(await refused([member("without-tasks")], "ticket", first), noTasks);
  const agent = (person: string, its: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: anaId, roles: [person] } },
  });
  assert.deepEqual(await refused([agent("all", "without-tasks")], "ticket", first), noTasks);
  assert.deepEqual(await refused([agent("without-tasks", "all")], "ticket", first), noTasks);
  // The last values decide, and the ticket was one of team Red.
  assert.deepEqual(await refused([member("of-blue")], "ticket", second), denied);
  assert.deepEqual(await refused(all, "ticket", second), [
    ...["access.restricted", "A record of task would be restored too. A task that is called gone stays away."],
    [],
  ]);

  // Without its team, the ticket is another one for these conditions. The link has its name only for who may read it.
  await remove("team", blue);
  const ofLink = (fields: readonly string[]): Heard => [
    "access.denied",
    "Rights depend on a field of ticket that comes back with another value. This needs the right to read all of ticket and to change this field.",
    fields,
  ];
  assert.deepEqual(await refused([member("without-tasks", "restorer")], "ticket", first), ofLink(["team"]));
  assert.deepEqual(await refused([member("blind")], "ticket", first), ofLink([]));
  // A link comes back to a ticket. The same if no ticket has lost one.
  await remove("team", red);
  const ofTeam = await refused([member("teams")], "team", blue);
  assert.equal(ofTeam[0], "access.denied");
  assert.deepEqual(await refused([member("teams")], "team", red), ofTeam);

  assert.equal(await restore(all, "ticket", first), 3);
  assert.equal(await restore(all, "team", blue), 3);
  const tickets = (await rows(acme))["ticket"] ?? [];
  assert.deepEqual(
    tickets.map((row) => [row["id"], row["team_id"]]),
    [
      [first, null],
      [bare, blue],
    ],
  );
});

test(`${engine}: (S) S-049.3: what pointed to a record is gone too, and what comes back has to fit once more`, async (t) => {
  const others = ["ticket.read", "ticket.update", "task.read", "task.restore"].map((right) => allow(right));
  const roles = {
    ...role(
      "all",
      rights.map((right) => allow(right)),
    ),
    // Never sees a ticket with a task that is called secret. That task lies in the trash with it.
    ...role("careful", [
      ...others.slice(2),
      allow("ticket.restore"),
      allow("ticket.read", {
        where: ({ record }) => related(record, "task.ticket").none((task) => task.title.eq("secret")),
      }),
    ]),
    ...role("of-a-team", [...others, allow("ticket.restore", { where: ({ record }) => record.team.isSet() })]),
  };
  const { add, remove, refused, restore } = await deskFor(t, { model, own: roles });
  const [blue, secret, plain] = [1, 2, 3].map(idOf) as [string, string, string];
  await add(acme, [
    { collection: "team", id: blue, values: { name: "Blue" } },
    ...[secret, plain].map((id) => ({
      collection: "ticket",
      id,
      values: { title: "a", team: blue, status: "st_open" },
    })),
    { collection: "task", id: idOf(11), values: { title: "secret", ticket: secret } },
    { collection: "task", id: idOf(12), values: { title: "a", ticket: plain } },
  ]);
  await remove("ticket", secret);
  await remove("ticket", plain);
  const nobodys = await refused([member("careful")], "ticket", idOf(99));
  assert.equal(nobodys[0], "data.not_found");
  for (const id of [secret, plain]) {
    assert.deepEqual(await refused([member("careful")], "ticket", id), nobodys);
  }
  // It had a team when it was deleted, and has none when it comes back.
  await remove("team", blue);
  assert.deepEqual(await refused([member("of-a-team")], "ticket", plain), denied);
  assert.equal(await restore(all, "ticket", plain), 3);
});
