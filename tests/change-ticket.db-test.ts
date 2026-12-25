// A ticket is changed and closed on a server, through `actions`, `access`, `data` and `database`: never past what
// somebody else changed, and without telling what is hidden (RFC 23 rule 49, RFC 24 rules 10 to 22 and 57).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Asker, makeAccess } from "@unpublished/access";
import { type ActionReport, type ActionRequest, makeCatalog, makeRunner } from "@unpublished/actions";
import { makeRecordStore } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { allow, defineAction, defineRole, target, text as words } from "@unpublished/sdk";
import { openFor } from "./support/database.ts";

const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
const [acme, anaId, evaId] = [uuid("aa"), uuid("a1"), uuid("e1")];
const [ana, eva] = [anaId, evaId].map((member) => ({ kind: "member", member }) as const) as [Asker, Asker];

const app = (id: string) => ({ owner: "app", id });
const own = (name: string) => ({ ...app(`fld_${name}`), name });
const text = (name: string) => ({ ...own(name), type: "string", max: 20, required: false, unique: false }) as const;
const collection = (name: string, fields: Model["collections"][number]["fields"]) => ({
  ...({ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal" } as const),
  ...{ extendable: true, indexes: [], pointedAtBy: [], fields },
});
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    collection("ticket", [
      ...[text("title"), text("reason")],
      {
        ...{ ...own("customer"), type: "relation", target: app("col_customer"), required: false, unique: false },
        ...{ global: false, onDelete: "restrict" },
      },
      {
        ...{ ...own("status"), type: "state", initial: app("st_open") },
        states: [
          { id: "st_open", name: "open", category: "active", effects: [] },
          { id: "st_closed", name: "closed", category: "done", effects: ["locked"] },
        ],
        transitions: [
          {
            ...{ ...app("tr_close"), action: "close", from: [app("st_open")], to: app("st_closed") },
            require: [app("fld_reason")],
          },
          { ...app("tr_reopen"), action: "reopen", from: [app("st_closed")], to: app("st_open"), require: [] },
        ],
      },
    ]),
    {
      ...collection("customer", [text("name")]),
      pointedAtBy: [{ collection: app("col_ticket"), field: app("fld_customer") }],
    },
  ],
};

/** Its code read nothing, but the ticket was locked and tested before it began. */
const mark = defineAction("ticket.mark", {
  ...{ summary: "Mark a ticket", output: {}, writes: ["ticket.title"], risk: "low" },
  input: { ticket: target("ticket"), title: words({ required: true }) },
  async run(ctx, { ticket, title }) {
    await ctx.data.ticket.update(ticket, { title });
    return {};
  },
});
const changes = ["ticket.read", "ticket.create", "ticket.update", "ticket.close", "ticket.reopen", "ticket.mark"];
const roles = {
  // Eva sees every customer, and Ana only those who are called Kim.
  chief: [...changes, "customer.read", "customer.create"].map((right) => allow(right)),
  agent: [
    ...changes.map((right) => allow(right)),
    allow("customer.read", { where: ({ record }) => record.name.eq("Kim") }),
  ],
};

async function deskOf(t: TestContext) {
  const { database, tables, rowsIn } = await openFor(t, model);
  const made = makeCatalog(model, [{ owner: "app", definitions: [mark] }]);
  assert.ok(made.ok, JSON.stringify(made));
  const { actions } = made;
  const read = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(read.ok, JSON.stringify(read));
  const { access } = read;
  const reports: ActionReport[] = [];
  const outcome = makeRunner({
    ...{ actions, model, access, plugins: [], hooks: [] },
    run: new Map([[mark.name, mark.run]]),
    data: makeRecordStore(database, { model, tables, access, catalog: actions.catalog }),
    principalsOf: async (_, asker) => {
      const member = "member" in asker ? String(asker.member) : assert.fail();
      return [{ kind: "member", member, roles: [member === evaId ? "chief" : "agent"] }];
    },
    contextOf: () => ({ settings: { get: () => assert.fail() }, use: () => assert.fail() }),
    report: (entry) => reports.push(entry),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { runner } = outcome;
  const ask = (action: string, input: object, more: Partial<ActionRequest> = {}) =>
    runner.runAction({ workspaceId: acme, asker: ana, cause: "request", action, input, ...more });
  const make = async (name: string, values: object) => {
    const answer = await ask(`${name}.create`, values, { asker: eva });
    assert.ok(answer.ok, JSON.stringify(answer));
    return String(Object(answer.output).id);
  };
  const everything = () => rowsIn(acme);
  const row = async () => {
    const { title, reason, customer_id: customer, status, version } = (await everything())["ticket"]?.[0] ?? {};
    return { title, reason, customer, status, version };
  };
  return { ask, make, everything, row, reports };
}
type Answer = Awaited<ReturnType<Awaited<ReturnType<typeof deskOf>>["ask"]>>;
const codeOf = (answer: Answer) => (answer.ok ? "saved" : answer.code);
const saved = (output: object) => ({ ok: true, output, hidden: false, repeated: false });

test("a request changes a ticket only with the version that it saw, and code after step 9 needs none", async (t) => {
  const { ask, make, everything, row, reports } = await deskOf(t);
  const id = await make("ticket", { title: "a" });
  const before = await everything();
  assert.equal(codeOf(await ask("ticket.update", { id, title: "b" })), "data.version_required");
  assert.equal(codeOf(await ask("ticket.close", { id, reason: "done" })), "data.version_required");
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await ask("ticket.mark", { ticket: id, title: "b" }), saved({}));
  const { title, version } = await row();
  assert.deepEqual([title, version], ["b", 2]);
  assert.deepEqual(reports, []);
});

test("S-051 a request closes a ticket, which then changes only after it is open again", async (t) => {
  const { ask, make, everything, row, reports } = await deskOf(t);
  const id = await make("ticket", { title: "a" });
  assert.equal(codeOf(await ask("ticket.close", { id, version: 1 })), "input.invalid");
  const closed = saved({ id, version: 2, status: "closed" });
  assert.deepEqual(await ask("ticket.close", { id, version: 1, reason: "done" }), closed);
  assert.deepEqual(await row(), { title: "a", reason: "done", customer: null, status: "st_closed", version: 2 });
  const before = await everything();
  const refused: [code: string, action: string, input: object][] = [
    ["data.locked", "ticket.update", { id, version: 2, title: "b" }],
    ["data.locked", "ticket.mark", { ticket: id, title: "b" }],
    ["data.version_conflict", "ticket.close", { id, version: 1, reason: "again" }],
    ["state.not_allowed", "ticket.close", { id, version: 2, reason: "again" }],
  ];
  for (const [code, action, input] of refused) {
    assert.equal(codeOf(await ask(action, input)), code, action);
    assert.deepEqual(await everything(), before, action);
  }
  assert.deepEqual(await ask("ticket.reopen", { id, version: 2 }), saved({ id, version: 3, status: "open" }));
  assert.deepEqual(await ask("ticket.update", { id, version: 3, title: "b" }), saved({ id, version: 4 }));
  assert.deepEqual(reports, []);
});

test("of two who change or close one ticket at the same moment, exactly one is saved", async (t) => {
  const { ask, make, row, everything } = await deskOf(t);
  const id = await make("ticket", { title: "a" });
  for (let version = 1; version <= 9; version += 2) {
    const [first, second] = await Promise.all([
      ask("ticket.update", { id, version, title: `by Ana ${version}` }),
      ask("ticket.close", { id, version, reason: `by Eva ${version}` }, { asker: eva }),
    ]);
    // Whoever comes second hears of the lock or of the version, by who was first.
    const lost = first.ok ? "data.version_conflict" : "data.locked";
    assert.deepEqual([first, second].map(codeOf).toSorted(), [lost, "saved"].toSorted());
    const now = await row();
    assert.deepEqual([now.version, now.status], [version + 1, first.ok ? "st_open" : "st_closed"]);
    const next = first.ok
      ? await ask("ticket.update", { id, version: version + 1, title: "next" })
      : await ask("ticket.reopen", { id, version: version + 1 });
    assert.equal(codeOf(next), "saved");
  }
  const versions = ((await everything())["sys_change"] ?? [])
    .map(({ version }) => Number(version))
    .toSorted((a, b) => a - b);
  assert.deepEqual(
    versions,
    Array.from({ length: 11 }, (_, index) => index + 1),
  );
});

test("(S) RFC 24 rule 57: a hidden customer that is sent back as it was given stays, and is not told", async (t) => {
  const { ask, make, row, everything } = await deskOf(t);
  const [kim, hidden] = [await make("customer", { name: "Kim" }), await make("customer", { name: "marked" })];
  const id = await make("ticket", { title: "a", customer: hidden });
  const answer = await ask("ticket.update", { id, version: 1, title: "b", customer: { unavailable: true } });
  assert.deepEqual(answer, saved({ id, version: 2 }));
  assert.deepEqual(await row(), { title: "b", reason: null, customer: hidden, status: "st_open", version: 2 });
  const before = await everything();
  // Its ID is refused like one that nobody has, although it is what stands there.
  for (const customer of [hidden, uuid("ff")]) {
    const refused = await ask("ticket.update", { id, version: 2, customer });
    assert.partialDeepStrictEqual(refused, { ok: false, code: "data.not_found", fields: ["customer"] });
  }
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await ask("ticket.update", { id, version: 2, customer: kim }), saved({ id, version: 3 }));
  assert.equal((await row()).customer, kim);
});

test("(S) a change that comes twice with one repeat key is made once, and the version is a part of the request", async (t) => {
  const { ask, make, row } = await deskOf(t);
  const id = await make("ticket", { title: "a" });
  const change = (version: number) => ask("ticket.update", { id, version, title: "b" }, { key: "k1" });
  assert.deepEqual(await change(1), saved({ id, version: 2 }));
  // Without the key, this version would be an old one by now.
  assert.deepEqual(await change(1), { ...saved({ id, version: 2 }), repeated: true });
  assert.equal(codeOf(await change(2)), "request.key_reused");
  const { title, version } = await row();
  assert.deepEqual([title, version], ["b", 2]);
});
