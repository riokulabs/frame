// One action saves one record in one workspace, and only for whoever may: from the request to the rows on the server,
// through `actions`, `access`, `data` and `database` together.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { type ActionReport, type ActionRequest, makeCatalog, makeRunner } from "@unpublished/actions";
import { makeRecordStore } from "@unpublished/data";
import { type CallOptions, type Database, stored } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { allow, defineAction, defineRole, text } from "@unpublished/sdk";
import { openFor } from "./support/database.ts";

const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
const [acme, birch, anaId, evaId, tomId] = [uuid("aa"), uuid("bb"), uuid("a1"), uuid("e1"), uuid("f1")];
const [ana, eva, tom] = [anaId, evaId, tomId].map((member) => ({ kind: "member", member }) as const) as [
  Asker,
  Asker,
  Asker,
];
const now = "2026-12-23T10:00:00.123Z";

const own = (name: string) => ({ owner: "app", id: `fld_${name}`, name });
const [open, closed] = [
  { id: "st_open", name: "open", category: "active", effects: [] },
  { id: "st_closed", name: "closed", category: "done", effects: [] },
] as const;
const stateOf = ({ id }: { id: string }) => ({ owner: "app", id });
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    {
      ...{ owner: "app", id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", mode: "normal" },
      ...{ extendable: true, indexes: [], pointedAtBy: [] },
      fields: [
        { ...own("title"), type: "string", max: 20, required: true, unique: false },
        { ...own("priority"), type: "enum", options: ["low", "normal", "high"], required: false, unique: false },
        {
          ...{ ...own("status"), type: "state", states: [open, closed], initial: stateOf(open) },
          transitions: [
            {
              ...stateOf({ id: "tr_close" }),
              action: "close",
              from: [stateOf(open)],
              to: stateOf(closed),
              require: [],
            },
          ],
        },
      ],
    },
  ],
};

const phone = defineAction("ticket.phone", {
  ...{ summary: "Open a ticket for somebody who called", output: {}, writes: ["ticket"], risk: "low" },
  input: { title: text({ required: true }), priority: text(), chosen: text() },
  async run(ctx, { title, priority, chosen: id }) {
    await ctx.data("ticket").create({ title, ...(priority && { priority }), ...(id && { id }) });
    return {};
  },
});
const agent = defineRole("agent", {
  grants: [
    allow("ticket.create", { where: ({ record }) => record.priority.ne("high") }),
    ...["ticket.read", "ticket.update", "ticket.close", "ticket.phone"].map((right) => allow(right)),
  ],
});

/** Ana and Eva have the role `agent` in Acme, and nobody has one in Birch. */
async function deskOf(t: TestContext, limits: CallOptions = {}) {
  const { database: own, tables, rowsIn } = await openFor(t, model);
  const database: Database = {
    ...own,
    transaction: (workspace, run, more) => own.transaction(workspace, run, { ...more, ...limits }),
  };
  const made = makeCatalog(model, [{ owner: "app", definitions: [phone] }]);
  assert.ok(made.ok, JSON.stringify(made));
  const { actions } = made;
  const read = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [{ file: "access/agent.ts", name: "agent", value: agent }],
  });
  assert.ok(read.ok, JSON.stringify(read));
  const { access } = read;
  const roles = new Set([`${acme} ${anaId}`, `${acme} ${evaId}`]);
  const principalsOf = async ({ workspaceId }: { workspaceId: string }, asker: Asker): Promise<Principal[]> => {
    const member = "member" in asker ? asker.member : undefined;
    if (member === undefined || !roles.has(`${workspaceId} ${member}`)) {
      return [];
    }
    const person = { member, roles: ["agent"] };
    return asker.kind === "agent"
      ? [{ kind: "agent", chain: [{ roles: ["agent"] }], actsFor: person }]
      : [{ kind: "member", ...person }];
  };
  const reports: ActionReport[] = [];
  let next = 100;
  const outcome = makeRunner({
    ...{ actions, model, access, principalsOf, plugins: [], hooks: [] },
    run: new Map([[phone.name, phone.run]]),
    data: makeRecordStore(database, { model, tables, access, catalog: actions.catalog }),
    contextOf: () => ({ settings: { get: () => assert.fail() }, use: () => assert.fail() }),
    report: (entry) => reports.push(entry),
    ...{ now: () => new Date(now), newIds: () => () => uuid(next++) },
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { runner } = outcome;
  const ask = (action: string, input: object, more: Partial<ActionRequest> = {}) =>
    runner.runAction({ workspaceId: acme, asker: ana, cause: "request", action, input, ...more });
  const everything = async () => ({ acme: await rowsIn(acme), birch: await rowsIn(birch) });
  return { ask, everything, reports, roles, database: own };
}

const ticketRow = {
  ...{ workspace_id: acme, version: 1, edit_version: 1, created_at: now, updated_at: now },
  ...{ created_by: anaId, updated_by: anaId, status: "st_open" },
};
/** The folded forms of a title. RFC 28 rule 5 makes the name. */
const foldTable = "sys_fold1_ticket_9d63f9365f";
const recordRow = { workspace_id: acme, collection: "app.col_ticket", state: "live", leads_to: null, marks: null };
const commitRow = { workspace_id: acme, at: now, cause: "request", member: anaId, form: 1 };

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

test("a ticket cannot be changed or closed yet: the store refuses, and every table is as before", async (t) => {
  const { ask, everything, reports } = await deskOf(t);
  assert.ok((await ask("ticket.create", { title: "Help", priority: "low" })).ok);
  const before = await everything();
  const named = { id: uuid(101), version: 1 };
  for (const [action, input] of [
    ["ticket.update", { ...named, priority: "normal" }],
    ["ticket.close", named],
  ] as const) {
    const answer = await ask(action, input);
    assert.equal(answer.ok ? "it was changed" : answer.code, "action.failed", action);
    assert.match(String(reports.pop()?.error), /cannot do this yet: (update|a transition)/, action);
    assert.deepEqual(await everything(), before, action);
  }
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
    assert.deepEqual(history.map(({ record }) => record).sort(), ticket.map(({ id }) => id).sort());
    assert.deepEqual(others, {});
  }
});
