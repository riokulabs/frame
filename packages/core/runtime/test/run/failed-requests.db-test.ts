// In production, the number in the answer of a failed request finds its entry in the log.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, joined, secret, started } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

const typed = "zebrafish-7";
const routes = `import { refuse, route } from "@unpublished/sdk";
  const fail = (value: unknown) => { throw value; };
  export const no = route("GET /no", { handle: () => refuse("${typed}") });
  export const text = route("GET /text", { handle: () => fail("${typed}") });
  export const empty = route("GET /empty", { handle: () => fail(undefined) });
  export const error = route("GET /error", { handle: () => fail(Object.assign(new Error("${typed}"), { name: "${typed}", code: "${typed}" })) });`;
const hooks = `import { defineHook } from "@unpublished/sdk";
  const run = () => { throw new Error("${typed}"); };
  export const guard = defineHook("app.guard", { on: "ticket.linger", at: "before", run });
  export const extra = defineHook("app.extra", { on: "ticket.create", at: "before", optional: true, run });`;

test("(S) S-103.3: each failed request has one entry with the number of its answer, and no word that somebody typed", async (t) => {
  const settings = { ...production, APP__CORE__ENVIRONMENT: "production", LEAKED: secret.join("") };
  const { send, output, tell, ended, database, workspace } = await started(t, undefined, settings, {
    "routes/all.ts": routes,
    "hooks/all.ts": hooks,
  });
  await joined(database, workspace, ana, "agent");
  const numbers: string[] = [];
  const fails = async (line: string, as?: string, body?: object) => {
    const [method = "", path = ""] = line.split(" ");
    const headers = { "X-Request-Id": "0".repeat(32), "X-Typed": typed };
    const answer = await send(method, path, { headers, ...(as && { as }), ...(body && { body }) });
    assert.ok(Number(answer.status) >= 400, `${line}: ${answer.status}`);
    numbers.push(answer.json.request);
  };
  await fails("GET /api/v1/tickets");
  await fails(`GET /api/v1/tickets/019b0000-0000-7000-8000-0000000000ff?${typed}`, ana);
  await fails(`GET /${typed}`, ana);
  await fails("POST /api/v1/tickets", ana, { [typed]: typed });
  assert.equal((await send("POST", "/api/v1/tickets", { as: ana, body: { name: typed } })).status, 201);
  await fails("GET /no", ana);
  await fails("DELETE /no", ana);
  await fails("POST /api/v1/tickets/leak", ana);
  await fails("POST /api/v1/tickets/linger", ana);
  await Promise.all(["/text", "/empty", "/error"].map((path) => fails(`GET ${path}`, ana)));
  tell("SIGTERM");
  await ended;

  const all = output.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter(({ request }) => request !== undefined);
  // The ticket was made although this hook failed, so it is no failure of the request.
  const isSkipped = ({ event }: { readonly event: string }) => event === "action.hook_skipped";
  assert.deepEqual(
    all.filter(isSkipped).map(({ level, action, hook }) => [level, action, hook]),
    [["warn", "ticket.create", "app.extra"]],
  );
  const entries = all.filter((entry) => !isSkipped(entry));
  const told = new Map(
    entries.map(({ request, level, event, route, plugin, hook }) => [request, [level, event, hook ?? route ?? plugin]]),
  );
  assert.deepEqual([entries.length, told.size], [numbers.length, numbers.length]);
  const failed = numbers.slice(0, 8).map((number) => told.get(number));
  assert.deepEqual(failed, [
    ["info", "auth.required", undefined],
    ["info", "request.invalid", "rest"],
    ["info", "request.unknown_address", undefined],
    ["info", "input.invalid", "rest"],
    ["info", "action.refused", "GET /no"],
    ["info", "request.wrong_method", undefined],
    ["error", "action.failed", undefined],
    ["error", "action.hook_failed", "app.guard"],
  ]);
  assert.deepEqual(
    numbers.slice(8).flatMap((number) => told.get(number)?.slice(0, 2)),
    Array(3).fill(["error", "system.unexpected"]).flat(),
  );
  for (const hidden of [typed, ...secret, "0".repeat(32)]) {
    assert.ok(!output.stdout.includes(hidden), hidden);
  }
});
