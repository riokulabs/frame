// The code of the failure that a request was answered with, for the log of whoever runs the app.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edge } from "../../src/server/server.ts";
import { open, ping } from "../support/app.ts";

const ada = ["Cookie: s=ada"];
const own = { code: "csat.own_code", message: "ada@example.com" };
const answers: Readonly<Record<string, Edge["answer"]>> = {
  fine: async () => ({ status: 200, body: "" }),
  "one of its own": async (ctx) => ctx.failed(own),
  "one that it did not send": async (ctx) => ({ ...ctx.failed(own), status: 200 }),
  thrown: async () => assert.fail(),
};

test("a request knows the code that it failed with, also one that its caller does not get", async (t) => {
  const failures: (string | undefined)[] = [];
  let answer = answers["fine"] ?? assert.fail();
  const { ask, server } = await open(t, {
    edges: [ping(async (...given) => answer(...given))],
    async around(request, run) {
      void request.closed.then(() => failures.push(request.failure));
      await run();
    },
  });
  server.running();
  await ask("GET /w/acme/api/ping");
  await ask("GET /nothing", ada);
  for (const one of Object.values(answers)) {
    answer = one;
    await ask("GET /w/acme/api/ping", ada);
  }
  assert.deepEqual(failures, [
    ...["auth.required", "request.unknown_address"],
    ...[undefined, "csat.own_code", undefined, "system.unexpected"],
  ]);

  answer = () => new Promise(() => {}); // It is broken off, and its code never ends.
  const asked = ask("GET /w/acme/api/ping", ada);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await server.stop("now");
  assert.match((await asked).body, /"system\.busy"/u);
  assert.equal(failures.at(-1), "system.busy");
});
