// Who may read what happened to a deleted record, before and after its last values went (RFC 25 rules 30 and 61).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, type HistoryPage, related } from "@unpublished/contracts";
import { actingFor } from "../delete/support/acting.ts";
import { later } from "../delete/support/deleting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { acme, anaId, birch, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const model = modelOf(
  {
    team: [text("name")],
    ticket: [text("title"), text("salary"), link("team", "team", "unlink")],
    task: [text("title"), link("ticket", "ticket", "cascade")],
    event: [text("label"), link("ticket", "ticket", "cascade")],
    payment: [text("title")],
  },
  ["event"],
);
const free = (rule: object) => rule as never;
const titled =
  (value: string) =>
  ({ record }: { record: { title: { eq(value: string): unknown } } }) =>
    record.title.eq(value);
type Team = { record: { team: { name: { eq(value: string): unknown; ne(value: string): unknown } } } };
const isBlue = ({ record }: Team) => record.team.name.eq("Blue");
const isNotRed = ({ record }: Team) => record.team.name.ne("Red");
type Turned = { record: { team: { name: { eq(value: string): { not(): unknown } } } } };
const isTurnedRed = ({ record }: Turned) => record.team.name.eq("Red").not();
const isA = titled("a");
// What a condition asks about the tasks of a ticket.
type Tasks = { record: never };
const tasks = ({ record }: Tasks) =>
  related(record, "task.ticket") as never as Record<
    "some" | "none" | "every",
    (of: (one: { title: { eq(value: string): unknown } }) => unknown) => unknown
  >;
const noneHeld = (asked: Tasks) => tasks(asked).none((one) => one.title.eq("hold"));
const everyFree = (asked: Tasks) => tasks(asked).every((one) => one.title.eq("free"));
const isUntitled = ({ record }: { record: { title: { isSet(): { not(): unknown } } } }) => record.title.isSet().not();
const role = (name: string, ...grants: ReturnType<typeof allow>[]) => ({ [name]: defineRole(name, { grants }) });
const reads = (rule?: object) => (rule === undefined ? allow("ticket.read") : allow("ticket.read", free(rule)));
const every = model.collections.flatMap(({ name }) =>
  ["create", "read", "update", "delete", "restore"].map((verb) => `${name}.${verb}`),
);
const own = {
  ...role("all", ...every.filter((right) => !["event.update"].includes(right)).map((right) => allow(right))),
  ...role("tickets", reads()),
  ...role("none-held", reads({ where: noneHeld, history: true }), allow("task.read")),
  ...role("every-free", reads({ where: everyFree, history: true }), allow("task.read")),
  // What this release cannot read has no values, and must not count as a record with an empty title.
  ...role("untitled", reads({ where: isUntitled, history: true })),
  ...role("past", reads({ where: isA, history: true })),
  ...role("as-now", reads({ where: isA })),
  ...role("others", reads({ where: titled("b"), history: true })),
  ...role("two", reads({ fields: ["title"] }), reads({ where: isA, fields: ["salary"], history: true })),
  ...role("of-blue", reads({ where: isBlue, history: true }), allow("team.read")),
  ...role("turned", reads({ where: isTurnedRed, history: true }), allow("team.read")),
  ...role("not-red", reads({ where: isNotRed, history: true }), allow("team.read")),
};
const [ticket, team, payment, unknown] = [idOf(1), idOf(2), idOf(3), idOf(4)];
const all = [member("all")];
const inDays = (days: number, hours = 0) => new Date(Date.parse(later) + (days * 24 + hours) * 3_600_000).toISOString();
const [lastDay, dayAfter] = [inDays(30, -1), inDays(30, 1)];

/** A ticket of team Blue whose salary was changed, and then it was deleted. */
async function desk(t: TestContext, more: object = {}) {
  const acting = await actingFor(t, { model, own: { ...own, ...more } });
  const { act, others } = acting;
  const make = (name: string, id: string, values: object) =>
    act(all, `${name}.create`, (data) => data(name).create({ id, ...values }));
  const remove = (name: string, id: string) => act(all, `${name}.delete`, (data) => data(name).delete(id));
  await make("team", team, { name: "Blue" });
  await make("ticket", ticket, { title: "a", salary: "marked", team });
  await act(all, "ticket.update", (data) => data("ticket").update(ticket, { salary: "more" }, { version: 1 }));
  const look = (who: string | Principal, clock?: string, id = ticket, name = "ticket") =>
    acting.look([typeof who === "string" ? member(who) : who], name, id, clock);
  return {
    ...{ ...acting, make, remove, look },
    refused: async (code: string, ...asked: Parameters<typeof look>) => {
      await assert.rejects(look(...asked), (error: { code?: string; message: string }) => {
        assert.equal(error.code, code, JSON.stringify(asked));
        assert.doesNotMatch(error.message, /marked/u);
        return true;
      });
    },
    /** What no action can do. */
    set: (table: string, values: object, id = ticket) =>
      others.transaction(acme, ({ build, run }) =>
        run(
          build
            .updateTable(table)
            .set(values)
            .where("workspace_id", "=", acme)
            .where(table === "sys_trash" ? "record" : "id", "=", id),
        ),
      ),
    emptyTrash: () =>
      others.transaction(acme, ({ build, run }) => run(build.deleteFrom("sys_trash").where("workspace_id", "=", acme))),
  };
}
const shown = ({ entries }: HistoryPage) =>
  entries.map(({ kind, fields }) => [kind, ...fields.map(({ field }) => field)].join(" "));
const whole = ["delete", "update salary", "create title salary team"];

test(`${engine}: (S) for 30 days, the last values of a deleted record decide who may read its past`, async (t) => {
  const { remove, look, refused } = await desk(t);
  await remove("ticket", ticket);
  for (const who of ["tickets", "past", "of-blue", "not-red", "turned"]) {
    assert.deepEqual(shown(await look(who, lastDay)), whole, who);
  }
  await refused("access.denied", "as-now");
  const agent = { kind: "agent", chain: [{ roles: ["as-now"] }], actsFor: { member: anaId, roles: ["past"] } } as const;
  await refused("access.denied", agent);
  for (const who of ["others", "nobody"]) {
    await refused("data.not_found", who);
  }
  // Nobody can say any more which team that was, also not that it was another one than Red.
  await remove("team", team);
  for (const who of ["of-blue", "not-red", "turned"]) {
    await refused("data.not_found", who);
  }
  const [, , made] = (await look("tickets")).entries;
  assert.deepEqual(made?.fields.at(-1), { field: "team", old: null, new: { unavailable: true } });
});

test(`${engine}: (S) after that, only who may read every record reads on, and nobody sees more than before`, async (t) => {
  const { remove, look, refused, emptyTrash, set } = await desk(t);
  await remove("ticket", ticket);
  assert.deepEqual(shown(await look("two", lastDay)), ["delete", "update salary", "create title salary"]);
  // The row can still stand in the trash, or be of a newer release, or have gone.
  for (const [begin, clock] of [
    [async () => {}, dayAfter],
    [() => set("sys_trash", { form: 2 }), lastDay],
    [emptyTrash, lastDay],
    [() => set("sys_record", { state: "gone" }), dayAfter],
  ] as const) {
    await begin();
    assert.deepEqual(shown(await look("tickets", clock)), whole);
    assert.deepEqual(shown(await look("two", clock)), ["delete", "create title"]);
    for (const who of ["past", "as-now", "of-blue", "others", "untitled", "nobody"]) {
      await refused("data.not_found", who, clock);
    }
  }
  assert.deepEqual(await look("tickets", inDays(401)), { entries: [], more: false });
  await refused("data.not_found", "past", inDays(401));
});

test(`${engine}: (S) a restriction that opens the past needs the last values too`, async (t) => {
  const stays = defineRestriction("ticket.read", free({ must: isA, message: "Only a", history: true }));
  const { remove, look, refused } = await desk(t, { stays });
  await remove("ticket", ticket);
  assert.deepEqual(shown(await look("tickets", lastDay)), whole);
  await refused("data.not_found", "tickets", dayAfter);
});

test(`${engine}: (S) the ID of a deleted record opens nothing as one of another collection or company`, async (t) => {
  const { make, remove, look, refused, others } = await desk(t);
  await make("payment", payment, { title: "marked" });
  await remove("payment", payment);
  assert.equal((await look("all", undefined, payment, "payment")).entries.length, 2);
  await others.transaction(birch, ({ build, run }) =>
    run(
      build
        .insertInto("sys_record")
        .values({ workspace_id: birch, id: unknown, collection: "app.col_ticket", state: "deleted" }),
    ),
  );
  for (const clock of [lastDay, dayAfter]) {
    await refused("data.not_found", "tickets", clock, payment);
    await refused("data.not_found", "tickets", clock, unknown);
    // It is there, and hidden from them.
    await refused("data.not_found", "others", clock);
  }
});

test(`${engine}: a record that came back has all of it in one history, and the last deletion decides`, async (t) => {
  const { act, remove, restore, look, refused } = await desk(t);
  // What an action does itself is not there yet.
  const during = await act(all, "ticket.delete", async (data) => {
    await data("ticket").delete(ticket);
    return data("ticket").history(ticket);
  });
  assert.deepEqual(shown(during), whole.slice(1));
  await restore(all, "ticket", ticket);
  assert.deepEqual(shown(await look("past"))[1], "delete");
  await act(all, "ticket.update", (data) => data("ticket").update(ticket, { title: "b" }, { version: 4 }));
  await remove("ticket", ticket);
  assert.deepEqual(
    (await look("others")).entries.map(({ kind, version }) => [kind, version]),
    [
      ["delete", 6],
      ["update", 5],
      ["restore", 4],
      ["delete", 3],
      ["update", 2],
      ["create", 1],
    ],
  );
  await refused("data.not_found", "past");
});

test(`${engine}: an append-only record that went along has its values from the trash, as long as they are there`, async (t) => {
  const { make, remove, look } = await desk(t);
  const [event, task] = [idOf(5), idOf(6)];
  await make("event", event, { label: "kept", ticket });
  await make("task", task, { title: "x", ticket });
  await remove("ticket", ticket);
  const made = async (name: string, id: string, clock?: string) =>
    (await look("all", clock, id, name)).entries.find(({ kind }) => kind === "create");
  const link = { field: "ticket", old: null, new: { unavailable: true } };
  assert.deepEqual((await made("event", event))?.fields, [{ field: "label", old: null, new: "kept" }, link]);
  assert.deepEqual((await made("task", task))?.fields[1], link);
  const after = await made("event", event, dayAfter);
  assert.deepEqual([after?.kept, after?.fields], [false, [{ field: "label" }, { field: "ticket" }]]);
});

test(`${engine}: (S) a condition about what points to a record fits no deleted one, also not with none or every`, async (t) => {
  for (const who of ["none-held", "every-free"]) {
    const { make, remove, look, refused } = await desk(t);
    await make("task", idOf(6), { title: "free", ticket });
    assert.equal((await look(who)).entries.length, 2, who);
    await make("task", idOf(7), { title: "hold", ticket });
    await refused("data.not_found", who);
    // Both tasks go along, so nobody can say any more what they were.
    await remove("ticket", ticket);
    await refused("data.not_found", who);
  }
});
