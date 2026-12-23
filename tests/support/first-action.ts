// Tickets in two workspaces, and actions on them through `actions`, `access`, `data` and `database` together.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { type ActionReport, type ActionRequest, makeCatalog, makeRunner } from "@unpublished/actions";
import { makeRecordStore } from "@unpublished/data";
import type { CallOptions, Database } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { allow, defineAction, defineRole, text } from "@unpublished/sdk";
import { openFor } from "./database.ts";

export const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
export const [acme, birch, anaId, evaId, tomId] = [uuid("aa"), uuid("bb"), uuid("a1"), uuid("e1"), uuid("f1")];
export const [ana, eva, tom] = [anaId, evaId, tomId].map((member) => ({ kind: "member", member }) as const) as [
  Asker,
  Asker,
  Asker,
];
export const now = "2026-12-23T10:00:00.123Z";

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
export async function deskOf(t: TestContext, limits: CallOptions = {}) {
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
