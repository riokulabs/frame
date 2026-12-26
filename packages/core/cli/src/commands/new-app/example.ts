// The small example of a new app: tickets, a role for them, an action, and its test (RFC 26 rule 44).
const schema = `{
  "format": 1,
  "id": "col_ticket",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "title": "subject",
  "fields": [
    { "id": "fld_ticket_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": true },
    {
      "id": "fld_ticket_priority",
      "name": "priority",
      "type": "enum",
      "options": ["normal", "high"],
      "default": "normal",
      "personal": false
    }
  ]
}
`;

/** On the computer of the developer, whoever signs up gets it. */
export const exampleRole = "agent";
const access = `import { allow, defineRole } from "@unpublished/sdk";

export const ${exampleRole} = defineRole("${exampleRole}", {
  grants: [allow("ticket.read"), allow("ticket.create"), allow("ticket.report")],
});
`;

const action = `import { defineAction, string } from "@unpublished/sdk";

export const report = defineAction("ticket.report", {
  summary: "Open a ticket that cannot wait",
  input: { subject: string({ required: true, max: 200 }) },
  output: {},
  writes: ["ticket"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.ticket.create({ subject: input.subject, priority: "high" });
    return {};
  },
});
`;

const actionTest = `import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("a ticket that cannot wait has a high priority", async () => {
  const desk = await app.workspace();
  const agent = await desk.member({ roles: ["${exampleRole}"] });
  await agent.run("ticket.report", { subject: "The door does not close" });
  const { records } = await agent.find({ from: "ticket" });
  assert.deepEqual(records.map(({ priority }) => priority), ["high"]);
});
`;

export const example = {
  "schema/ticket.json": schema,
  "access/roles.ts": access,
  "actions/report.ts": action,
  "tests/report.test.ts": actionTest,
};
