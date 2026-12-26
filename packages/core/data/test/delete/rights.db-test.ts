// Who may delete a record and what belongs to it (RFC 25 rules 9 to 15). The answer never tells whether something points to it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { DataError } from "../../src/error.ts";
import { acme, anaId, idOf, member, system } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { actingFor } from "./support/acting.ts";
import { type Given, link, modelOf, text } from "./support/deleting.ts";

const model = modelOf(
  {
    team: [text("name")],
    ticket: [text("title"), link("team", "team", "unlink")],
    task: [text("title"), link("ticket", "ticket", "cascade", true)],
    message: [link("ticket", "ticket", "cascade", true)],
    "csat.survey": [link("ticket", "ticket", "cascade", true)],
    // No role may read one.
    note: [link("ticket", "ticket", "restrict")],
    contract: [text("title")],
    case: [text("title")],
    hold: [text("title"), link("case", "case", "cascade", true), link("contract", "contract", "restrict")],
  },
  ["message"],
);
const tickets = [allow("ticket.delete"), allow("ticket.read", { fields: ["title"] })];
const teams = [allow("team.delete"), allow("team.read")];
const cases = [allow("case.delete"), allow("case.read")];
const role = (name: string, grants: ReturnType<typeof allow>[]) => ({ [name]: defineRole(name, { grants }) });
const own = {
  ...role("reader", [allow("ticket.read", { fields: ["title"] })]),
  ...role("without-tasks", tickets),
  ...role("with-tasks", [...tickets, allow("task.delete")]),
  ...role("with-own-tasks", [
    ...[...tickets, allow("task.delete", { where: ({ record, principal }) => record.createdBy.eq(principal.member) })],
  ]),
  ...role("teams", teams),
  ...role("teams-and-some", [
    ...[...teams, allow("ticket.update", { fields: ["team"] })],
    allow("ticket.read", { fields: ["team"], where: ({ record }) => record.title.eq("a") }),
  ]),
  ...role("teams-and-all", [
    ...[...teams, allow("ticket.update", { fields: ["team"] }), allow("ticket.read", { fields: ["team"] })],
  ]),
  ...role("cases", [
    ...cases,
    allow("hold.read"),
    allow("hold.delete", { where: ({ record }) => record.title.eq("a") }),
  ]),
  ...role("cases-and-all", [...cases, allow("hold.read"), allow("hold.delete")]),
  // Both use a relation: the first one from the ticket to its team, and the second one from the task to its ticket.
  ...role("clerk", [
    allow("ticket.update", { fields: ["title"], where: ({ record }) => record.team.name.eq("Blue") }),
    allow("task.update", { fields: ["title"], where: ({ record }) => record.ticket.title.eq("a") }),
  ]),
  closed: defineRestriction("contract.update", {
    must: ({ record }) => related(record, "hold.contract").none((hold) => hold.title.eq("active")),
    message: "A contract with an active hold stays as it is.",
  }),
  kept: defineRestriction("task.delete", {
    ...{ must: ({ record }) => record.title.ne("kept"), message: "A task that is called kept stays." },
  }),
};
const actions = {
  ...{ "ticket.drop": ["ticket"], "ticket.purge": ["ticket", "task"], "team.close": ["team"] },
  ...{ "team.empty": ["team", "ticket.team"], "case.close": ["case"], "case.purge": ["case", "hold"] },
};

type Refusal = readonly [code: string, message: string];
/** The refusal as a whole, or nothing if the record is gone. */
async function deskFor(t: TestContext, records: readonly Given[]) {
  const { act, add, rows } = await actingFor(t, { model, own, actions });
  await add(acme, records);
  return {
    rows: () => rows(acme),
    async deletes(
      who: readonly Principal[],
      action: string,
      id: string,
      version?: number,
    ): Promise<Refusal | undefined> {
      const [collection = ""] = action.split(".");
      try {
        await act(who, action, (data) => data(collection).delete(id, version === undefined ? {} : { version }));
        return undefined;
      } catch (error) {
        assert.ok(error instanceof DataError, String(error));
        const { code, message, fields, current } = error;
        assert.deepEqual([fields, current, Object.keys(error).includes("id")], [[], undefined, false]);
        return [code, message];
      }
    },
  };
}
const denied: Refusal = ["access.denied", "You may not do this."];
const noTasks: Refusal = ["access.denied", "This can delete records of task too, and you may not delete these."];

test(`${engine}: (S) S-049.3: whoever may not delete hears the same, whether something points to the ticket or not`, async (t) => {
  const [full, bare, free, other] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
  const { deletes, rows } = await deskFor(t, [
    ...[full, bare, free, other].map((id) => ({ collection: "ticket", id, values: { title: "a" } })),
    { collection: "note", id: idOf(9), values: { ticket: full } },
    ...[full, free, other].flatMap((ticket, index) =>
      ["task", "message", "csat.survey"].map((collection, place) => ({
        ...{ collection, id: idOf(10 * (index + 1) + place) },
        values: { ticket, ...(collection === "task" && { title: "a" }) },
      })),
    ),
  ]);
  const refused: readonly (readonly [role: string, action: string, version: number | undefined, Refusal])[] = [
    ["reader", "ticket.delete", undefined, denied],
    ["without-tasks", "ticket.delete", undefined, noTasks],
    ["without-tasks", "ticket.delete", 9, noTasks],
    // The action may delete tickets without a grant, but it says nothing about tasks.
    ["reader", "ticket.drop", undefined, noTasks],
  ];
  const before = await rows();
  for (const [name, action, version, refusal] of refused) {
    for (const id of [full, bare]) {
      assert.deepEqual(await deletes([member(name)], action, id, version), refusal, `${name} ${action} ${version}`);
    }
  }
  // Only whoever may delete all of it hears that something keeps it.
  const kept: Refusal = ["data.in_use", "A record of note points to this one."];
  assert.deepEqual(await deletes([member("with-tasks")], "ticket.delete", full), kept);
  assert.deepEqual(await deletes([member("reader")], "ticket.purge", full), kept);
  assert.deepEqual(await rows(), before);

  // A task goes along whoever made it. For messages, which are only added, and for the records of a plugin nobody asks.
  assert.equal(await deletes([member("with-own-tasks")], "ticket.delete", free), undefined);
  assert.equal(await deletes([member("reader")], "ticket.purge", other), undefined);
  const after = await rows();
  assert.deepEqual([after["task"]?.length, after["message"]?.length, after["sys_trash"]?.length], [1, 1, 8]);
});

test(`${engine}: (S) S-049.3: where rights depend on a link or on what goes along, it needs the right to all of it`, async (t) => {
  const [blue, red, green, black, held, open, last, more] = [1, 2, 3, 4, 5, 6, 7, 8].map(idOf) as string[] as [
    ...[string, string, string, string, string, string, string, string],
  ];
  const { deletes, rows } = await deskFor(t, [
    ...[blue, red, green, black].map((id) => ({ collection: "team", id })),
    ...[held, open, last, more].map((id) => ({ collection: "case", id })),
    ...[blue, green, black].map((team, index) => ({ collection: "ticket", id: idOf(20 + index), values: { team } })),
    ...[held, last, more].map((one, index) => ({ collection: "hold", id: idOf(30 + index), values: { case: one } })),
  ]);
  const ofLink: Refusal = [
    "access.denied",
    "Rights depend on ticket.team. This needs the right to read all of ticket and to change this field.",
  ];
  const ofHold: Refusal = [
    "access.denied",
    "Rights depend on the records of hold. This needs the right to read and to delete all of them.",
  ];
  const before = await rows();
  for (const [action, names, ids, refusal] of [
    ["team.delete", ["teams", "teams-and-some"], [blue, red], ofLink],
    ["team.close", ["teams-and-some"], [blue, red], ofLink],
    ["case.delete", ["cases"], [held, open], ofHold],
  ] as const) {
    for (const [name, id] of names.flatMap((one) => ids.map((id) => [one, id] as const))) {
      assert.deepEqual(await deletes([member(name)], action, id), refusal, `${action} ${name}`);
    }
  }
  assert.deepEqual(await rows(), before);
  for (const [action, name, id] of [
    ["team.delete", "teams-and-all", green],
    ["team.empty", "teams", black],
    ["case.delete", "cases-and-all", last],
    ["case.purge", "cases", more],
  ] as const) {
    assert.equal(await deletes([member(name)], action, id), undefined, action);
  }
  const after = await rows();
  assert.deepEqual([after["team"]?.length, after["case"]?.length, after["hold"]?.length], [2, 2, 1]);
});

test(`${engine}: (S) S-049.3: a person and their agent both need the right, and a role of its own counts alone`, async (t) => {
  const ids = [1, 2, 3].map(idOf) as [string, string, string];
  const [first, second, stays] = ids;
  const { deletes, rows } = await deskFor(t, [
    ...ids.map((id) => ({ collection: "ticket", id })),
    ...ids.map((ticket, index) => ({
      ...{ collection: "task", id: idOf(10 + index), values: { ticket, title: ticket === stays ? "kept" : "a" } },
    })),
  ]);
  const agent = (person: string, its: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: anaId, roles: [person] } },
  });
  assert.deepEqual(await deletes([agent("with-tasks", "without-tasks")], "ticket.delete", first), noTasks);
  assert.deepEqual(await deletes([agent("without-tasks", "with-tasks")], "ticket.delete", first), noTasks);
  assert.deepEqual(await deletes([system("without-tasks")], "ticket.delete", first), noTasks);
  assert.deepEqual(await deletes([member("with-tasks"), system("without-tasks")], "ticket.delete", first), noTasks);
  assert.deepEqual(await deletes([member("with-tasks")], "ticket.delete", stays), [
    "access.restricted",
    "A record of task would be deleted too. A task that is called kept stays.",
  ]);
  // Not even an action that names the tasks.
  assert.equal((await deletes([member("reader")], "ticket.purge", stays))?.[0], "access.restricted");
  assert.equal((await rows())["task"]?.length, 3);
  assert.equal(await deletes([agent("with-tasks", "with-tasks")], "ticket.delete", first), undefined);
  assert.equal(await deletes([system("with-tasks")], "ticket.delete", second), undefined);
  assert.deepEqual(
    (await rows())["ticket"]?.map(({ id }) => id),
    [stays],
  );
});
