// A record and a member that have one ID, from the time when that was possible: each has a history of its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRole, type HistoryPage } from "@unpublished/contracts";
import { stored } from "@unpublished/database";
import { writeAddedMember } from "../../src/history/history.ts";
import { makeRecordStore } from "../../src/run/run.ts";
import { changeMember, ofCore, type PartAccess, type Save } from "../../src/save/save.ts";
import { acme, catalog, idOf, model } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const [shared, tom] = [idOf(500), idOf(1)];
const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;
const roles = {
  tickets: [allow("ticket.read", { fields: ["title"] }), allow("ticket.create"), allow("ticket.update")],
  members: [allow("core.member.read"), allow("core.role.list")],
};
const as = (role: keyof typeof roles): readonly Principal[] => [{ kind: "member", member: tom, roles: [role] }];

test(`${engine}: (S) a record and a member with one ID each show their own history, on each page and at the same version`, async (t) => {
  const { database, tables } = await databaseFor(t, model);
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const now = () => new Date(at(9));
  const store = makeRecordStore(database, { model, tables, access: outcome.access, catalog, now });
  let commits = 0;
  const change = (day: number, action: string, work: (save: Save) => Promise<unknown>) =>
    store.attempt(
      acme,
      async ({ begin }) => {
        const head = {
          id: idOf(++commits),
          now: at(day),
          newId: () => assert.fail(),
          action,
          cause: "request",
        } as const;
        const save = begin({ ...head, caller: "member:1", member: tom });
        await work(save);
        await save.end([]);
      },
      AbortSignal.timeout(5000),
    );
  const tickets = (action: string, work: (data: ReturnType<PartAccess["data"]>) => Promise<unknown>) => (save: Save) =>
    work(save.part({ name: action, by: { kind: "member", member: tom } }, as("tickets")).data("ticket"));
  // Versions 1 and 2 of both, in turn.
  await change(
    1,
    "ticket.create",
    tickets("ticket.create", (data) => data.create({ id: shared, title: "First" })),
  );
  await database.transaction(acme, async (session) => {
    const moment = stored("datetime", at(2));
    await session.run(
      session.build.insertInto("sys_member").values({
        ...{ workspace_id: acme, id: shared, version: 1, edit_version: 1, created_at: moment, updated_at: moment },
        ...{ user_id: null, kind: "person", state: "active", name: "Ana" },
      }),
    );
    const own = { id: shared, name: "Ana", roles: ["marked"], now: at(2), commit: idOf(90), cause: "command" } as const;
    await writeAddedMember(session, own);
  });
  await change(
    3,
    "ticket.update",
    tickets("ticket.update", (data) => data.update(shared, { title: "Second" }, { version: 1 })),
  );
  await change(4, "core.role.give", async (save) => {
    save.part({ name: "core.role.give", by: { kind: "member", member: tom } }, []);
    const what = { field: "roles", added: ["marked-second"] };
    await ofCore(save).during(() => changeMember(ofCore(save), { id: shared, version: 1 }, what));
  });

  const look = (role: keyof typeof roles, collection: string, options = {}): Promise<HistoryPage> =>
    store
      .read(
        acme,
        async () => as(role),
        undefined,
      )(collection)
      .history(shared, options);
  const shown = ({ entries }: HistoryPage) =>
    entries.map(({ version, action, fields }) => [version, action, ...fields.map((one) => "new" in one && one.new)]);
  const ofTicket = [
    [2, "ticket.update", "Second"],
    [1, "ticket.create", "First"],
  ];
  const whole = await look("tickets", "ticket");
  assert.deepEqual(shown(whole), ofTicket);
  assert.doesNotMatch(JSON.stringify(whole), /marked|core\.|Ana/u);
  const first = await look("tickets", "ticket", { limit: 1 });
  const second = await look("tickets", "ticket", { limit: 1, before: first.next });
  assert.deepEqual([shown(first), shown(second), second.more], [[ofTicket[0]], [ofTicket[1]], false]);
  assert.deepEqual(shown(await look("members", "core.member")), [
    [2, "core.role.give", ["marked-second"]],
    [1, "core.role.give", "Ana", ["marked"]],
  ]);
});
