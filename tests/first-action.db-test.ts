// One action saves one record in one workspace, and only for whoever may: from the request to the rows on the server,
// through `actions`, `access`, `data` and `database` together.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionRequest } from "@unpublished/actions";
import { stored } from "@unpublished/database";
import { acme, ana, anaId, birch, deskOf, eva, evaId, now, tom, uuid } from "./support/first-action.ts";

const ticketRow = {
  ...{ workspace_id: acme, version: 1, edit_version: 1, created_at: now, updated_at: now },
  ...{ created_by: anaId, updated_by: anaId, status: "st_open" },
};
/** The folded forms of a title. RFC 28 rule 5 makes the name. */
const foldTable = "sys_fold1_ticket_9d63f9365f";
const recordRow = { workspace_id: acme, collection: "app.col_ticket", state: "live", leads_to: null, marks: null };
const commitRow = { workspace_id: acme, at: now, cause: "request", member: anaId, form: 1 };
const outboxRow = { workspace_id: acme, at: now, events: [], form: 1 };

type Rows = Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
/** The rows with one text for each change in place of the hashes and salts, which are new each time. */
function readable({ sys_change: changes = [], sys_change_values: kept = [], ...others }: Rows) {
  const history = changes.map(({ record, version, commit, kind }) => {
    const { values } = kept.find((one) => one.record === record && one.version === version) ?? assert.fail();
    const texts = Object.entries(values as Record<string, [{ value: unknown }, { value: unknown }]>).map(
      ([field, [old, value]]) => `${field}: ${old.value} -> ${value.value}`,
    );
    return { record, version, commit, kind, fields: texts.toSorted() };
  });
  return { ...others, history };
}
const newTicket = (record: string, commit: string, priority: string) => ({
  ...{ record, version: 1, commit, kind: "create" },
  fields: [`app.fld_priority: null -> ${priority}`, "app.fld_status: null -> st_open", "app.fld_title: null -> Help"],
});

test("a person opens a ticket, and the server has it with its author and its history", async (t) => {
  const { ask, everything, reports } = await deskOf(t);
  const answer = await ask("ticket.create", { title: "Help", priority: "low" });
  const [commit, id] = [uuid(100), uuid(101)];
  assert.deepEqual(answer, { ok: true, output: { id, version: 1 }, hidden: false, repeated: false });
  const acmeHas = {
    ticket: [{ ...ticketRow, id, title: "Help", priority: "low" }],
    [foldTable]: [{ workspace_id: acme, id, title: "help" }],
    sys_record: [{ ...recordRow, id }],
    sys_commit: [{ ...commitRow, id: commit, action: "ticket.create", parts: [{ name: "ticket.create", by: ana }] }],
    sys_outbox: [{ ...outboxRow, commit }],
    history: [newTicket(id, commit, "low")],
  };
  const { acme: inAcme, birch: inBirch } = await everything();
  assert.deepEqual([readable(inAcme), inBirch], [acmeHas, {}]);
  assert.deepEqual(reports, []);
});

// Its right takes the place of the one to create, so that one's condition on the priority does not hold here.
test("RFC 23 rule 6: an action from code saves a ticket too, under its own name", async (t) => {
  const { ask, everything, reports } = await deskOf(t);
  const answer = await ask("ticket.phone", { title: "Help", priority: "high" });
  assert.deepEqual(answer, { ok: true, output: {}, hidden: false, repeated: false });
  const [commit, id] = [uuid(100), uuid(101)];
  const acmeHas = {
    ticket: [{ ...ticketRow, id, title: "Help", priority: "high" }],
    [foldTable]: [{ workspace_id: acme, id, title: "help" }],
    sys_record: [{ ...recordRow, id }],
    sys_commit: [{ ...commitRow, id: commit, action: "ticket.phone", parts: [{ name: "ticket.phone", by: ana }] }],
    sys_outbox: [{ ...outboxRow, commit }],
    history: [newTicket(id, commit, "high")],
  };
  const { acme: inAcme, birch: inBirch } = await everything();
  assert.deepEqual([readable(inAcme), inBirch], [acmeHas, {}]);
  assert.deepEqual(reports, []);
});

test("(S) whoever may not is refused, and every table of both workspaces is as before", async (t) => {
  const { ask, everything, roles } = await deskOf(t);
  assert.ok((await ask("ticket.create", { title: "Taken", priority: "low" })).ok);
  const taken = uuid(101);
  const before = await everything();
  const fits = { title: "Help", priority: "low" };
  const agentOfAna = { kind: "agent", agents: ["helper"], member: anaId } as const;
  const refused: [why: string, code: string, action: string, input: object, more?: Partial<ActionRequest>][] = [
    ["a high priority", "access.denied", "ticket.create", { ...fits, priority: "high" }],
    ["no priority: a gap opens nothing", "access.denied", "ticket.create", { title: "Help" }],
    ["Tom has no role", "access.denied", "ticket.create", fits, { asker: tom }],
    ["Tom, from code", "access.denied", "ticket.phone", fits, { asker: tom }],
    ["Ana has no role in Birch", "access.denied", "ticket.create", fits, { workspaceId: birch }],
    ["Ana in Birch, from code", "access.denied", "ticket.phone", fits, { workspaceId: birch }],
    ["an agent of Ana", "approval.not_available", "ticket.create", fits, { asker: agentOfAna }],
    ["a title that is too long", "input.invalid", "ticket.create", { ...fits, title: "x".repeat(21) }],
    ["the same, from code", "action.failed", "ticket.phone", { ...fits, title: "x".repeat(21) }],
    ["an ID that somebody has", "data.conflict", "ticket.phone", { ...fits, chosen: taken }],
  ];
  for (const [why, code, action, input, more] of refused) {
    const answer = await ask(action, input, more);
    assert.equal(answer.ok ? "it was saved" : answer.code, code, why);
    assert.deepEqual(await everything(), before, why);
  }
  roles.delete(`${acme} ${anaId}`);
  assert.equal(Object(await ask("ticket.create", fits)).code, "access.denied", "Ana has lost her role");
  assert.deepEqual(await everything(), before);
});

test("RFC 23 rule 10: an action whose statement takes too long says so, and nothing is saved", async (t) => {
  const { ask, everything, reports, database } = await deskOf(t, { statementMs: 200 });
  const chosen = uuid(7);
  const [held, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  // Whoever adds a row with the same ID waits until this one is saved or gone.
  const holding = database.transaction(acme, async ({ build, run }) => {
    const { workspace_id, version, edit_version, status } = ticketRow;
    const moment = stored("datetime", now);
    const row = {
      workspace_id,
      version,
      edit_version,
      status,
      id: chosen,
      title: "Held",
      created_at: moment,
      updated_at: moment,
    };
    await run(build.insertInto("ticket").values(row));
    held.resolve();
    await free.promise;
    throw new Error("not saved");
  });
  await Promise.race([held.promise, holding]);
  const answer = await ask("ticket.phone", { title: "Help", chosen });
  free.resolve();
  await assert.rejects(holding, /not saved/);
  assert.deepEqual(answer, {
    ...{ ok: false, code: "action.too_slow", message: "The action took longer than 5 seconds. Nothing was saved." },
    fix: "Do less at once.",
  });
  assert.deepEqual(
    reports.map(({ action, error }) => [action, Object(error).code]),
    [["ticket.phone", "database.too_slow"]],
  );
  assert.deepEqual(await everything(), { acme: {}, birch: {} });
});

test("a person changes the ticket that they saw, and whoever saw an older one hears what changed", async (t) => {
  const { ask, everything, reports } = await deskOf(t);
  assert.ok((await ask("ticket.create", { title: "Help", priority: "low" })).ok);
  const id = uuid(101);
  const change = (version: number, priority: string) => ask("ticket.update", { id, version, priority }, { asker: eva });
  assert.deepEqual(await change(1, "high"), { ok: true, output: { id, version: 2 }, hidden: false, repeated: false });
  const { acme: rows, birch: others } = await everything();
  const { ticket, history } = readable(rows) as ReturnType<typeof readable> & Rows;
  assert.deepEqual(ticket, [
    { ...ticketRow, id, title: "Help", priority: "high", version: 2, edit_version: 2, updated_by: evaId },
  ]);
  assert.deepEqual(
    history.map(({ version, kind, fields }) => [version, kind, fields]),
    [
      [1, "create", newTicket(id, "", "low").fields],
      [2, "update", ["app.fld_priority: low -> high"]],
    ],
  );
  const answer = await change(1, "normal");
  assert.ok(!answer.ok);
  assert.deepEqual([answer.code, answer.current], ["data.version_conflict", { version: 2, changed: ["priority"] }]);
  assert.equal(reports.length, 0);
  const closed = { ok: true, output: { id, version: 3, status: "closed" }, hidden: false, repeated: false };
  assert.deepEqual(await ask("ticket.close", { id, version: 2 }), closed);
  const again = await ask("ticket.close", { id, version: 3 });
  assert.equal(again.ok ? "it was closed twice" : again.code, "state.not_allowed");
  const { acme: closing, birch: untouched } = await everything();
  assert.deepEqual(readable(closing).history.at(-1)?.fields, ["app.fld_status: st_open -> st_closed"]);
  assert.deepEqual([untouched, reports.length], [others, 0]);
});

test("(S) of 50 calls at once, each row stands in the workspace of its call and names its member", async (t) => {
  const { ask, everything, roles } = await deskOf(t);
  roles.add(`${birch} ${anaId}`).add(`${birch} ${evaId}`);
  const calls = Array.from({ length: 50 }, (_, index) => ({
    ...{ workspaceId: index % 2 === 0 ? acme : birch, asker: index % 3 === 0 ? ana : eva, title: `call ${index}` },
  }));
  const answers = await Promise.all(
    calls.map(({ title, ...from }) => ask("ticket.create", { title, priority: "low" }, from)),
  );
  assert.deepEqual(
    answers.filter(({ ok }) => !ok),
    [],
  );
  const { acme: inAcme, birch: inBirch } = await everything();
  for (const [workspaceId, tables] of [
    [acme, inAcme],
    [birch, inBirch],
  ] as const) {
    const {
      ticket = [],
      [foldTable]: folds = [],
      sys_record: records = [],
      sys_commit: commits = [],
      sys_outbox: outbox = [],
      ...rest
    } = tables;
    const { history, ...others } = readable(rest);
    const wanted = calls.filter((call) => call.workspaceId === workspaceId);
    const people = wanted.map(({ asker }) => "member" in asker && asker.member);
    assert.deepEqual(
      ticket.map(({ title, created_by: by }) => `${title} ${by}`).sort(),
      wanted.map(({ title }, index) => `${title} ${people[index]}`).sort(),
    );
    assert.deepEqual(records.map(({ id }) => id).sort(), ticket.map(({ id }) => id).sort());
    // Each title is in small letters already.
    assert.deepEqual(
      folds.map(({ id, title }) => `${id} ${title}`).sort(),
      ticket.map(({ id, title }) => `${id} ${title}`).sort(),
    );
    assert.deepEqual(commits.map(({ member }) => member).sort(), people.toSorted());
    assert.deepEqual(outbox.map(({ commit }) => commit).sort(), commits.map(({ id }) => id).sort());
    assert.deepEqual(history.map(({ record }) => record).sort(), ticket.map(({ id }) => id).sort());
    assert.deepEqual(others, {});
  }
});
