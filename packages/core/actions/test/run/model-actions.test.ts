// RFC 23 rule 49: a request changes a record and moves its state, without code of the app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { type ActionRequest, makeCatalog, makeRunner, type RunnerOptions } from "@unpublished/actions";
import { allow, defineRole } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { model } from "../fixtures/helpdesk-model.ts";
import { type MemoryOptions, memoryData, principalsIn } from "../support/memory-data.ts";
import { ana, checkingFix, codeOf, settings, tom } from "../support/runner.ts";

const idOf = (index: number) => `0197f0c2-0000-7000-8000-${String(index).padStart(12, "0")}`;
const [open, hidden, nobodys, acme, secret, survey, ben] = [1, 2, 3, 4, 5, 6, 7].map(idOf) as [string, ...string[]] as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
const ofTicket = { priority: "high", requester: acme, status: "open", version: 3 };
const there = [
  { collection: "ticket", id: open, subject: "Help", ...ofTicket },
  { collection: "ticket", id: hidden, subject: "marked", ...ofTicket },
  { collection: "customer", id: acme, name: "Acme" },
  { collection: "customer", id: secret, name: "marked" },
  { collection: "csat.survey", id: survey, ticket: open, score: 2, version: 3 },
  { collection: "core.member", id: ben, name: "Ben", version: 3 },
];
const rights = [
  "ticket.create",
  "ticket.update",
  "ticket.delete",
  "ticket.restore",
  "ticket.close",
  "csat.survey.update",
  "core.member.update",
];

/** Ana may do all of `rights`, but not read what is marked. Tom may do nothing. */
function appOf({ more, ...options }: Omit<MemoryOptions, "names"> & { more?: Partial<RunnerOptions> } = {}) {
  const made = makeCatalog(model, []);
  assert.ok(made.ok);
  const { actions } = made;
  const writer = defineRole("writer", { grants: rights.map((right) => allow(right)) });
  const access = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [{ file: "access/roles.ts", name: "writer", value: writer }],
  });
  assert.ok(access.ok, JSON.stringify(access));
  const data = memoryData({
    names: ["core.member", ...model.collections.map(({ name }) => name)],
    there,
    shows: (_, { subject, name }) => subject !== "marked" && name !== "marked",
    moves: { "ticket.close": { status: "closed" } },
    ...options,
  });
  const outcome = makeRunner({
    ...{ actions, model, plugins: [], hooks: [], access: access.access, data, run: new Map() },
    principalsOf: principalsIn({ "A ana": ["writer"] }),
    contextOf: () => ({ settings, use: () => assert.fail() }),
    report: ({ error }) => assert.fail(String(error)),
    ...more,
  });
  assert.ok(outcome.ok);
  const runner = checkingFix(outcome.runner);
  const request = (action: string, input: object, rest: Partial<ActionRequest> = {}) =>
    ({ workspaceId: "A", asker: ana, cause: "request", action, input, ...rest }) as const;
  return {
    ...{ data, actions },
    run: (...given: Parameters<typeof request>) => runner.runAction(request(...given)),
    dryRun: (...given: Parameters<typeof request>) => runner.dryRun(request(...given)),
  };
}
type App = ReturnType<typeof appOf>;
const good = { id: open, version: 3, subject: "Now" };
const partOf = (name: string) => ({ name, by: ana, asked: true });
const notFound = (...fields: string[]) => ({
  ...{
    ok: false,
    code: "data.not_found",
    message: `There is no such record, or you may not see it: ${fields.join(", ")}.`,
    fields,
  },
});
const done = (output: object) => ({ ok: true, output, hidden: false, repeated: false });
const nothingAsked = ({ data }: App) => assert.deepEqual([data.asked, data.saved], [[], []]);

test("an action of the model hands over the version of its caller, but only for the record that it changes", async () => {
  const app = appOf();
  assert.equal((await app.run("ticket.update", { ...good, requester: acme })).ok, true);
  assert.deepEqual(app.data.loaded, [{ version: 3 }, undefined]);
});

test("an update asks data for what was given, with the version and as asked, and for nothing else", async () => {
  const { run, data } = appOf();
  // `priority` has a default, which must not overwrite what the record holds.
  assert.deepEqual(await run("ticket.update", { ...good, resolution: null }), done({ id: open, version: 4 }));
  const values = { subject: "Now", resolution: null };
  assert.deepEqual(data.asked, [
    { collection: "ticket", id: open, values, seen: { version: 3 }, part: partOf("ticket.update") },
  ]);
  assert.equal(data.saved.length, 1);
  assert.deepEqual(data.saved[0]?.bearers, [{ kind: "member", member: "ana", roles: ["writer"] }]);
});

test("RFC 50 rules 10 and 13: the name of a member changes in the same way, and only when the request itself asks", async () => {
  const { run, data } = appOf();
  const input = { id: ben, version: 3, name: "Benno" };
  assert.deepEqual(await run("core.member.update", input), done({ id: ben, version: 4 }));
  assert.deepEqual(data.asked, [
    {
      ...{ collection: "core.member", id: ben, values: { name: "Benno" }, seen: { version: 3 } },
      part: partOf("core.member.update"),
    },
  ]);
});

test("the other version reaches data as what it is, and a version alone is passed on", async () => {
  const { run, data } = appOf();
  assert.equal((await run("ticket.update", { id: open, expectedEditVersion: 3, priority: "low" })).ok, true);
  assert.equal((await run("ticket.update", { id: open, version: 3 })).ok, true);
  assert.deepEqual(
    data.asked.map(({ values, seen }) => [values, seen]),
    [
      [{ priority: "low" }, { expectedEditVersion: 3 }],
      [{}, { version: 3 }],
    ],
  );
});

test("a transition asks data to move the record, and the answer has its new state", async () => {
  const { run, data } = appOf();
  const input = { id: open, version: 3, resolution: "Fixed" };
  assert.deepEqual(await run("ticket.close", input), done({ id: open, version: 4, status: "closed" }));
  assert.deepEqual(data.asked, [
    {
      ...{ collection: "ticket", id: open, transition: "close", values: { resolution: "Fixed" }, seen: { version: 3 } },
      part: partOf("ticket.close"),
    },
  ]);
});

test("a collection of a plugin is changed under its whole name", async () => {
  const { run, data } = appOf();
  const answer = await run("csat.survey.update", { id: survey, version: 3, score: 5 });
  assert.deepEqual(answer, done({ id: survey, version: 4 }));
  assert.deepEqual(
    data.asked.map(({ collection, values }) => [collection, values]),
    [["csat.survey", { score: 5 }]],
  );
});

test("what data refuses reaches the caller as it is, and nothing is saved", async () => {
  const refused = async (input: object, expected: object, options: Omit<MemoryOptions, "names"> = {}) => {
    for (const action of ["ticket.update", "ticket.close"]) {
      const app = appOf(options);
      assert.deepEqual(await app.run(action, { id: open, resolution: "x", ...input }), { ok: false, ...expected });
      assert.deepEqual([app.data.asked.length, app.data.saved], [1, []]);
    }
  };
  await refused({}, { code: "data.version_required", message: "Say which version you saw." });
  await refused(
    { version: 2 },
    {
      ...{ code: "data.version_conflict", message: "The record changed after you read it." },
      current: { version: 3, changed: [] },
    },
  );
  const refuse = () => new RaisedDataError("access.denied", "You may not change this.", ["resolution"]);
  const denied = { code: "access.denied", message: "You may not change this.", fields: ["resolution"] };
  await refused({ version: 3 }, denied, { refuse });
});

test("an error of the database in a transition is no fault of the action", async () => {
  const lost = Object.assign(new Error("secret-text"), { code: "database.unavailable" });
  const reports: unknown[] = [];
  const more = { report: ({ error }: { error: unknown }) => reports.push(error) };
  const app = appOf({ refuse: () => lost, more });
  assert.equal(codeOf(await app.run("ticket.close", { id: open, version: 3 })), "workspace.unavailable");
  assert.deepEqual([reports, app.data.saved], [[lost], []]);
});

test("a hidden ticket and one that nobody has give the same answer, whatever the version", async () => {
  const app = appOf();
  for (const action of ["ticket.update", "ticket.close"]) {
    for (const id of [hidden, nobodys, acme]) {
      for (const version of [{}, { version: 3 }, { version: 1 }, { expectedEditVersion: 9 }]) {
        assert.deepEqual(await app.run(action, { id, ...version, resolution: "x" }), notFound("id"));
      }
    }
  }
  nothingAsked(app);
});

test("the right comes first, then the input, then the record (rule 7)", async () => {
  const app = appOf();
  const denied = { ok: false, code: "access.denied", message: "You may not do this." };
  for (const id of [open, hidden, nobodys, "wrong"]) {
    assert.deepEqual(await app.run("ticket.update", { id }, { asker: tom }), denied);
  }
  assert.equal(codeOf(await app.run("ticket.update", { id: hidden, version: 0 })), "input.invalid");
  nothingAsked(app);
});

test("a link to a hidden record names its field, like one that nobody has", async () => {
  const app = appOf();
  for (const requester of [secret, nobodys]) {
    assert.deepEqual(await app.run("ticket.update", { ...good, requester }), notFound("requester"));
  }
  nothingAsked(app);
});

test("RFC 24 rule 57: a link that comes back as unavailable counts as not given", async () => {
  const { run, data } = appOf();
  const unavailable = { unavailable: true };
  assert.equal((await run("ticket.update", { ...good, requester: unavailable, assignee: unavailable })).ok, true);
  assert.deepEqual(data.asked[0]?.values, { subject: "Now" });

  const app = appOf();
  const anId = "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between";
  const faulty = async (action: string, input: object, field: string, expected = anId) =>
    assert.deepEqual(await app.run(action, input), {
      ...{ ok: false, code: "input.invalid", message: "The input does not fit the action.", fields: [field] },
      faults: [{ field, expected }],
    });
  for (const requester of [false, 1, "true", null].map((value) => ({ unavailable: value }))) {
    await faulty("ticket.update", { ...good, requester }, "requester");
  }
  await faulty("ticket.update", { ...good, requester: { unavailable: true, id: secret } }, "requester");
  await faulty("ticket.update", { ...good, requester: {} }, "requester");
  await faulty("ticket.update", { ...good, subject: unavailable }, "subject", "a text");
  await faulty("ticket.update", { ...good, id: unavailable }, "id");
  // A new ticket needs a requester, so there it is missing.
  await faulty("ticket.create", { subject: "New", requester: unavailable }, "requester", "a value");
  nothingAsked(app);
});

test("an agent, a risky command and a dry run are refused as for a new record", async () => {
  const app = appOf({
    more: { principalsOf: async (): Promise<Principal[]> => [{ kind: "member", member: "ana", roles: ["writer"] }] },
  });
  const agent = { kind: "agent", agent: "helper", member: "ana" } as unknown as typeof ana;
  assert.equal(codeOf(await app.run("ticket.update", good, { asker: agent })), "approval.not_available");
  assert.equal(codeOf(await app.dryRun("ticket.update", good)), "action.not_available");
  nothingAsked(app);

  const riskOf = () => ({ ok: true, level: "risky", failed: false }) as const;
  const risky = appOf({ more: { actions: { ...app.actions, riskOf } } });
  assert.equal(codeOf(await risky.run("ticket.update", good, { cause: "command" })), "approval.not_available");
  nothingAsked(risky);
});

test("S-049.3: restoring a record looks for it among the deleted ones, and gives its ID and version", async () => {
  const trash = [
    { collection: "ticket", id: nobodys, subject: "Help", ...ofTicket, version: 5 },
    { collection: "ticket", id: hidden, subject: "marked", ...ofTicket },
  ];
  const app = appOf({ trash });
  for (const id of [open, hidden, acme]) {
    assert.equal(codeOf(await app.run("ticket.restore", { id })), "data.not_found");
  }
  assert.equal(codeOf(await app.run("ticket.restore", { id: nobodys }, { asker: tom })), "access.denied");
  assert.deepEqual(app.data.saved, []);
  assert.deepEqual(await app.run("ticket.restore", { id: nobodys }), done({ id: nobodys, version: 6 }));
});

test("S-049.3: deleting a record gives its ID and nothing else", async () => {
  const app = appOf();
  const agent = { kind: "agent", agent: "helper", member: "ana" } as unknown as typeof ana;
  const ofAgent = appOf({ more: { principalsOf: async () => [{ kind: "member", member: "ana", roles: ["writer"] }] } });
  assert.equal(codeOf(await ofAgent.run("ticket.delete", { id: open }, { asker: agent })), "approval.not_available");
  assert.equal(codeOf(await app.run("ticket.delete", { id: open }, { cause: "command" })), "approval.not_available");
  assert.equal(codeOf(await app.run("ticket.delete", { id: open }, { asker: tom })), "access.denied");
  assert.equal(codeOf(await app.run("ticket.delete", { id: hidden, version: 3 })), "data.not_found");
  nothingAsked(app);
  assert.deepEqual(await app.run("ticket.delete", { id: open, version: 3 }), done({ id: open }));
  assert.deepEqual(
    app.data.asked.map(({ collection, id, seen }) => [collection, id, seen]),
    [["ticket", open, { version: 3 }]],
  );
});

test("after a collision data gets the same once more, and one change is saved", async () => {
  const { run, data } = appOf({ collisions: 1 });
  assert.deepEqual(await run("ticket.update", good), done({ id: open, version: 4 }));
  assert.equal(data.asked.length, 2);
  assert.deepEqual(data.asked[0], data.asked[1]);
  assert.equal(data.saved.length, 1);
});

test("a role that ends between two tries no longer counts", async () => {
  let asked = 0;
  // The first try ends in a collision.
  const principalsOf = async (): Promise<Principal[]> => {
    asked += 1;
    return [{ kind: "member", member: "ana", roles: asked < 2 ? ["writer"] : [] }];
  };
  const { run, data } = appOf({ collisions: 1, more: { principalsOf } });
  assert.equal(codeOf(await run("ticket.update", good)), "access.denied");
  assert.deepEqual([asked, data.asked.length, data.saved], [2, 1, []]);
});

test("rule 43: whoever may not read the ticket after the change hears nothing of it", async () => {
  // Nobody reads a ticket with this subject, or one that is closed.
  const { run, data } = appOf({
    shows: (_, { subject, status, name }) => ![subject, name].includes("marked") && status !== "closed",
  });
  const nothing = { ok: true, output: {}, hidden: true, repeated: false };
  assert.deepEqual(await run("ticket.update", { ...good, subject: "marked" }), nothing);
  assert.deepEqual(await run("ticket.close", { id: open, version: 3, resolution: "x" }), nothing);
  assert.equal(data.saved.length, 2);
});

test("the ID that was chosen for a new record is no record yet, so a link to it is one that nobody has", async () => {
  const app = appOf();
  const itself = { subject: "Help", id: nobodys, requester: nobodys };
  assert.deepEqual(await app.run("ticket.create", itself), notFound("requester"));
  nothingAsked(app);
});
