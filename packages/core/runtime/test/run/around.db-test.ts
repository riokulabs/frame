// A rule around routes in a whole app on a real database: it can only refuse more, and it sees what its caller may see.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, joined, kim, started } from "../support/app-with-rest.ts";

const files = {
  "routes/desk.ts": `import { around, route } from "@unpublished/sdk";
    const look = async ({ data }, next) => {
      const { status, code } = await next();
      return { seen: await data.ticket.count(), status, code };
    };
    export const desk = around("/desk/*", { roles: ["agent"] }, look as never);
    export const own = around("/own/*", look as never);
    export const list = route("GET /:area/list", { handle: () => "list" });
    export const guests = route("GET /desk/guests", { roles: ["guest"], handle: () => "guests" });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    export const agent = defineRole("agent", { grants: [allow("ticket.create"), allow("ticket.read")] });
    export const guest = defineRole("guest", { grants: [allow("ticket.create"), allow("ticket.read", own)] });`,
};

test("(S) a rule refuses whoever has none of its roles, spares nobody the rights of the route, and reads with those of its caller", async (t) => {
  const { database, workspace, send, link } = await started(t, undefined, {}, files);
  await joined(database, workspace, ana, "agent");
  await joined(database, workspace, kim, "guest");
  for (const as of [ana, ana, kim]) {
    assert.equal((await send("POST", "/api/v1/tickets", { as, body: { name: "A" } })).status, 201);
  }
  const ask = async (path: string, who: string | { readonly Cookie: string }) => {
    const { status, json } = await send("GET", path, typeof who === "string" ? { as: who } : { headers: who });
    return status === 200 ? json : [status, json.code];
  };
  assert.deepEqual(await ask("/desk/list", ana), { seen: 3, status: 200 });
  assert.deepEqual(await ask("/desk/list", kim), [403, "access.denied"]);
  assert.deepEqual(await ask("/desk/guests", ana), { seen: 3, status: 403, code: "access.denied" });
  assert.deepEqual(await ask("/desk/guests", kim), [403, "access.denied"]);
  assert.deepEqual(await ask("/own/list", kim), { seen: 1, status: 200 });
  assert.deepEqual(await ask("/own/list", await link()), [401, "auth.required"]);
});
