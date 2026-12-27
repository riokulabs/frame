// A route that takes a step of the schema, refuses with a sentence, and emits an event.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started } from "../support/app-with-rest.ts";

const files = {
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [
      { id: "fld_invoice_name", name: "name", type: "string", required: true },
      { id: "fld_invoice_lines", name: "lines", type: "integer" },
      { id: "fld_invoice_note", name: "note", type: "string" },
      {
        ...{ id: "fld_invoice_status", name: "status", type: "state", initial: "draft" },
        states: [
          { id: "st_invoice_draft", name: "draft", category: "active" },
          { id: "st_invoice_open", name: "open", category: "active" },
        ],
        transitions: [{ action: "issue", from: ["draft"], to: "open", event: "issued", require: ["note"] }],
      },
    ].map((field) => ({ personal: false, ...field })),
  },
  // Only the role `sender` may issue an invoice, and nobody has it. Kim sees only what is hers.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    export const sender = defineRole("sender", { grants: [allow("invoice.read"), allow("invoice.issue")] });
    export const accountant = defineRole("accountant", { grants:
      ["invoice.create", "invoice.read", "invoice.send", "invoice.force", "invoice.half"].map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [
      allow("invoice.create"), allow("invoice.read", own), allow("invoice.tell") ] });`,
  "hooks/hold.ts": `import { defineHook, refuse } from "@unpublished/sdk";
    export const hold = defineHook("app.hold", { on: "invoice.issue", at: "before",
      run(ctx, { input }: any) { if (input.note === "held") refuse("This invoice is on hold."); } });`,
  "routes/invoices.ts": `import { id, refuse, route, string, text } from "@unpublished/sdk";
    export const send = route("POST /invoices/:invoice/send", {
      action: "invoice.send", runsAs: "sender", writes: ["invoice"], calls: ["invoice.issue"], emits: ["invoice.sent"],
      params: { invoice: id("invoice") }, body: { note: string() },
      async handle({ params, body, data, emit }) {
        if (((await data.invoice.get(params.invoice)).lines ?? 0) === 0) refuse("An invoice needs a line.");
        await (data.invoice as any).issue(params.invoice, { note: body.note });
        emit("invoice.sent", params.invoice);
      },
    });
    export const force = route("POST /invoices/:invoice/force", {
      action: "invoice.force", writes: ["invoice"], calls: ["invoice.issue"], params: { invoice: id("invoice") },
      handle: ({ params, data }) => (data.invoice as any).issue(params.invoice, { note: "a" }),
    });
    export const half = route("POST /invoices/:invoice/half", {
      action: "invoice.half", writes: ["invoice"], params: { invoice: id("invoice") },
      handle: ({ params, data }) => (data.invoice as any).issue(params.invoice, { note: "a" }),
    });
    export const tell = route("POST /tell/:invoice", {
      action: "invoice.tell", writes: ["invoice"], emits: ["invoice.told"], params: { invoice: text() },
      handle: ({ params, emit }) => emit("invoice.told", params.invoice!),
    });`,
};

async function company(t: TestContext) {
  const { database, workspace, send } = await started(t, undefined, {}, files);
  const roles = { [ana]: "accountant", [kim]: "guest" };
  for (const [user, role] of Object.entries(roles)) {
    await addMember(database, workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, lines: number) =>
    String((await send("POST", "/api/v1/invoices", { as, body: { name: "Harbor", lines } })).json.id);
  const stateOf = async (invoice: string) =>
    (await send("GET", `/api/v1/invoices/${invoice}`, { as: ana })).json.status;
  const events = () =>
    database.read(workspace, async ({ build, rows }) => {
      const query = build.selectFrom("sys_commit").select("events").where("workspace_id", "=", workspace);
      const all = (await rows(query, { events: "json" })) as { events: { event: string; record: string }[] }[];
      return all.flatMap((row) => row.events.map(({ event, record }) => [event, record])).sort();
    });
  return { send, make, stateOf, events };
}

test("(S) a step in code needs the right to this step, and a route that names it", async (t) => {
  const { send, make, stateOf } = await company(t);
  const harbor = await make(ana, 1);
  assert.deepEqual(codeOf(await send("POST", `/invoices/${harbor}/force`, { as: ana })), [403, "access.denied"]);
  assert.deepEqual(codeOf(await send("POST", `/invoices/${harbor}/half`, { as: ana })), [500, "action.undeclared"]);
  assert.equal(await stateOf(harbor), "draft");
});
