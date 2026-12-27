// An action over REST, against a context of the test (RFC 37 rules 8 to 16).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer, CatalogAction, CatalogField, EdgeContext, EdgeRequest, Failure } from "@unpublished/sdk";
import rest from "../src/index.ts";

const id = "0197f0c2-0000-7000-8000-000000000005";
const ofType = (type: CatalogField["type"]): CatalogField => ({
  ...{ type, settings: {}, required: false },
  ...{ nullable: false, notEmpty: false },
});
const base = { owner: "app", source: "code", version: 1, summary: "Does it", systemWorkspaceOnly: false } as const;
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {}, calls: [], emits: [] };
const action = (name: string, more: Partial<CatalogAction> = {}): CatalogAction => ({
  ...{ name, ...base, ...nothing, permissions: [name], risk: "low" as const },
  ...{ input: {}, output: { id: ofType("id"), version: ofType("integer") }, takesVersion: false },
  ...more,
});
const onRecord = { target: "id", takesVersion: true };
const described = {
  actions: [
    ...["ticket", "csat.answer"].map((name) => action(`${name}.create`)),
    action("ticket.update", onRecord),
    action("ticket.delete", { ...onRecord, source: "collection", output: { id: ofType("id") } }),
    action("ticket.close", { target: "ticket", takesVersion: true }),
    action("ticket.import", { output: { count: ofType("integer") } }),
    action("core.note.create"),
    action("core.note.close", { target: "note" }),
  ],
  collections: [
    { name: "ticket", owner: "app", plural: "tickets", fields: {}, relations: {} },
    { name: "csat.answer", owner: "csat", plural: "answers", fields: {}, relations: {} },
  ],
  settings: { off: [] as string[] },
};

/** What `http` gives for a body that it cannot read. */
class NotRead extends Error {}
const notRead: Failure = { code: "request.invalid", message: "Body, line 1, column 1: This is not JSON." };

interface Sent {
  body?: unknown;
  /** Sent as it is. */
  text?: string;
  type?: string;
  headers?: Record<string, string>;
  query?: [string, string][];
  /** What the action gives. */
  gives?: Partial<ActionAnswer>;
  /** Stands in front of a link if the request had it. */
  before?: string;
  settings?: { off: string[] };
}

/** Sends one request, and gives the answer with every call of `run`. */
async function send(at: string, sent: Sent = {}) {
  const [method = "", address = ""] = at.split(" ");
  const { text = sent.body === undefined ? "" : JSON.stringify(sent.body), type = "application/json" } = sent;
  const calls: unknown[][] = [];
  const request = {
    method,
    path: address.split("/").slice(1),
    query: sent.query ?? [],
    headers: { ...(text === "" ? {} : { "content-type": type }), ...sent.headers },
    bytes: async () => new TextEncoder().encode(text),
    json: async () => {
      try {
        return JSON.parse(text);
      } catch {
        throw new NotRead();
      }
    },
  };
  const ctx = {
    described: sent.settings === undefined ? described : { ...described, settings: sent.settings },
    run: async (...call: unknown[]) => {
      calls.push(call);
      return { ok: true, output: { id, version: 8 }, hidden: false, repeated: false, ...sent.gives };
    },
    linkTo: (parts: readonly string[]) => `${sent.before ?? ""}/api/v1/${parts.join("/")}`,
    failureOf: (error: unknown) => (error instanceof NotRead ? notRead : undefined),
    failed: (failure: Failure) => ({ status: 499, headers: { "X-Failed": "yes" }, body: JSON.stringify(failure) }),
  };
  const answer = await rest.answer?.(ctx as unknown as EdgeContext, request as unknown as EdgeRequest);
  const { status, headers, body, route } = answer ?? assert.fail("rest has no answer");
  return { status, headers, body: body === undefined ? undefined : JSON.parse(String(body)), route, calls };
}

/** The request is refused by the edge: with this place in the text, and without a call. */
async function refused(at: string, sent: Sent, says: RegExp, fields?: string[]) {
  const { status, body, calls } = await send(at, sent);
  const what = `${at} ${JSON.stringify(sent)}`;
  assert.deepEqual([status, body.code, body.fields], [499, "request.invalid", fields], what);
  assert.match(body.message, says, what);
  assert.deepEqual(calls, [], what);
}

test("RFC 37 rules 8 to 12: an action gets its input as it came, with the target, the version and the key", async () => {
  const headers = { "if-match": '"7"', "idempotency-key": '"k1"' };
  const cases: [at: string, sent: Sent, call: unknown[]][] = [
    // Nothing is converted, and an unknown name stays in: the action says what is wrong.
    ["POST /tickets", { body: { priority: "5", nope: 1 } }, ["ticket.create", { priority: "5", nope: 1 }, undefined]],
    ["POST /tickets", {}, ["ticket.create", {}, undefined]],
    [
      `POST /tickets/${id}/close`,
      { body: { a: 1 }, headers },
      ["ticket.close", { a: 1, ticket: id, version: 7 }, "k1"],
    ],
    [
      `PATCH /tickets/${id}`,
      { body: { expectedEditVersion: 3 } },
      ["ticket.update", { expectedEditVersion: 3, id }, undefined],
    ],
    [`DELETE /tickets/${id}`, { headers }, ["ticket.delete", { id, version: 7 }, "k1"]],
    ["POST /tickets/import", { body: { id: "x" } }, ["ticket.import", { id: "x" }, undefined]],
    ["POST /core/note/create", { body: { text: "x" } }, ["core.note.create", { text: "x" }, undefined]],
    // Its address has no place for the target.
    ["POST /core/note/close", { body: { note: id } }, ["core.note.close", { note: id }, undefined]],
  ];
  for (const [at, sent, call] of cases) {
    assert.deepEqual((await send(at, sent)).calls, [call], at);
  }
});

test("RFC 37 rule 8: the body is an object of JSON with the right type, or is left out", async () => {
  for (const text of ["null", '"a"', "5", "[]", "[{}]"]) {
    await refused("POST /tickets", { text }, /^Body: expected an object/);
  }
  await refused("POST /tickets", { text: "{" }, /^Body, line 1, column 1/);
  const body = { subject: "Door" };
  for (const type of ["application/merge-patch+json", "text/plain", "application/problem+json", ""]) {
    await refused("POST /tickets", { body, type }, /^Header content-type: expected "application\/json"\.$/);
  }
  await refused(`PATCH /tickets/${id}`, { body, type: "text/plain" }, /"application\/merge-patch\+json"\.$/);
  for (const type of ["application/json; charset=utf-8", "Application/JSON"]) {
    assert.equal((await send("POST /tickets", { body, type })).calls.length, 1, type);
  }
});

test("RFC 37 rule 8: a merge patch is refused only where it means something else", async () => {
  const type = "application/merge-patch+json";
  const at = `PATCH /tickets/${id}`;
  const same = [{ subject: null }, { fee: { amount: "5" } }, { devices: [id] }, { visit: { start: "a", end: "b" } }];
  for (const body of same) {
    assert.deepEqual((await send(at, { body, type })).calls, [["ticket.update", { ...body, id }, undefined]]);
  }
  const other: [field: string, value: unknown][] = [
    ["visit", { start: "2026-12-23", end: null }],
    ["devices", { add: [id] }],
    ["devices", { remove: [id] }],
  ];
  for (const [field, value] of other) {
    const body = { subject: "Door", [field]: value };
    await refused(at, { body, type }, /application\/json\.$/, [field]);
    assert.deepEqual((await send(at, { body })).calls, [["ticket.update", { ...body, id }, undefined]]);
  }
});

test("RFC 37 rules 9, 11 and 13: what has its place elsewhere is refused, before anything about the input", async () => {
  const at = `POST /tickets/${id}/close`;
  await refused(at, { body: { ticket: id, nope: 1 } }, /"ticket" stands in the address/, ["ticket"]);
  await refused(at, { body: { version: 7 } }, /header If-Match/, ["version"]);
  await refused("POST /tickets", { body: { version: 7 } }, /header If-Match/, ["version"]);
  await refused(at, { query: [["dry", ""]] }, /behind the \?/);
  await refused(at, { headers: { "if-match": "*" } }, /^If-Match/, ["If-Match"]);
  await refused("POST /tickets", { headers: { "if-match": '"7"' } }, /^If-Match/, ["If-Match"]);
  await refused("POST /tickets", { headers: { "idempotency-key": '"' } }, /^Idempotency-Key/, ["Idempotency-Key"]);
});

test("RFC 37 rule 14: the output, its status and its headers", async () => {
  const json = { "Content-Type": "application/json" };
  const place = `/api/v1/tickets/${id}`;
  const hidden = { hidden: true };
  const cases: [at: string, sent: Sent, status: number, headers: object | undefined, body: unknown][] = [
    ["POST /tickets", {}, 201, { ...json, ETag: '"8"', Location: place }, { id, version: 8 }],
    [
      "POST /tickets",
      { before: "/w/acme" },
      201,
      { ...json, ETag: '"8"', Location: `/w/acme${place}` },
      { id, version: 8 },
    ],
    [
      "POST /csat/answers",
      {},
      201,
      { ...json, ETag: '"8"', Location: `/api/v1/csat/answers/${id}` },
      { id, version: 8 },
    ],
    // A record of the core has no address.
    ["POST /core/note/create", {}, 201, { ...json, ETag: '"8"' }, { id, version: 8 }],
    ["POST /tickets", { gives: { ...hidden, output: {} } }, 201, json, hidden],
    [`PATCH /tickets/${id}`, {}, 200, { ...json, ETag: '"8"' }, { id, version: 8 }],
    ["POST /tickets/import", { gives: { output: { count: 2, version: 8 } } }, 200, json, { count: 2, version: 8 }],
    ["POST /tickets/import", { gives: { output: {} } }, 200, json, {}],
    [`DELETE /tickets/${id}`, { gives: { output: { id } } }, 200, json, { id }],
    [`DELETE /tickets/${id}`, { gives: { ...hidden, output: {} } }, 200, json, hidden],
  ];
  for (const [at, sent, ...expected] of cases) {
    const { status, headers, body } = await send(at, sent);
    assert.deepEqual([status, headers, body], expected, `${at} ${JSON.stringify(sent)}`);
  }
});

test("RFC 37 rule 16: a failure of the action goes on as it came", async () => {
  const failure: Extract<ActionAnswer, { ok: false }> = {
    ...{ ok: false, code: "input.invalid", message: "Two values are wrong.", fields: ["priority"] },
    ...{ faults: [{ field: "priority", expected: "one of these: low, high" }], more: true },
    current: { version: 9, changed: ["priority"] },
  };
  const { status, body } = await send("POST /tickets", { gives: failure });
  assert.equal(status, 499);
  for (const [name, value] of Object.entries(failure).filter(([entry]) => entry !== "ok")) {
    assert.deepEqual(body[name], value, name);
  }
});

test("a change without its version is told the header, but not where code of the app forgot the version", async () => {
  const gives = { ok: false, code: "data.version_required", message: "It needs a version." } as const;
  const ofModel = await send(`DELETE /tickets/${id}`, { gives });
  assert.equal(ofModel.body.message, 'It needs a version. Send it in the header If-Match, such as "7".');
  const ofCode = await send(`POST /tickets/${id}/close`, { gives });
  assert.equal(ofCode.body.message, "It needs a version.");
});

test("RFC 36 rule 30: an error that nobody expected is left to the server", async () => {
  const broken = new Error("secret");
  const ctx = { described, failureOf: () => undefined, run: () => Promise.reject(broken) } as unknown as EdgeContext;
  const request = { method: "POST", path: ["tickets"], query: [], headers: {} };
  for (const bytes of [async () => new Uint8Array(), () => Promise.reject(broken)]) {
    const asked = rest.answer?.(ctx, { ...request, bytes } as unknown as EdgeRequest);
    await assert.rejects(asked ?? assert.fail(), broken);
  }
});

test("RFC 37 rule 4: an address that is not there, no ID, and another method with Allow", async () => {
  const code = async (at: string) => {
    const { body, headers, calls } = await send(at, { body: {} });
    assert.deepEqual(calls, []);
    return [body.code, headers];
  };
  const failed = { "X-Failed": "yes" };
  assert.deepEqual(await code("POST /nothing"), ["request.unknown_address", failed]);
  assert.deepEqual(await code("POST /tickets/abc/close"), ["data.not_found", failed]);
  assert.deepEqual(await code("GET /tickets/import"), ["request.wrong_method", { ...failed, Allow: "POST" }]);
});

test("RFC 37 rule 15: a dry run never becomes a real one, and totals are not built yet", async () => {
  const headers = { "if-match": '"7"', "idempotency-key": '"k1"' };
  for (const at of [
    ...["POST /tickets/.try", `PATCH /tickets/${id}/.try`, `DELETE /tickets/${id}/.try`],
    ...[`POST /tickets/${id}/close/.try`, "POST /tickets/import/.try", "POST /core/note/create/.try"],
    "POST /tickets/.totals",
    "QUERY /tickets/.totals",
  ]) {
    const { body, calls } = await send(at, { headers });
    assert.deepEqual([body.code, calls], ["request.unknown_address", []], at);
  }
});

test("RFC 37 rule 25: a good and a refused answer name the pattern of the address, and never the ID", async () => {
  for (const sent of [{}, { text: "5" }, { gives: { ok: false, code: "access.denied" } as const }]) {
    assert.equal((await send(`POST /tickets/${id}/close`, sent)).route, "/api/v1/tickets/{id}/close");
  }
});

test("RFC 37 rule 6: with a wrong name in off, nothing is answered at all", async () => {
  await assert.rejects(send("POST /tickets", { settings: { off: ["ticket.craete"] } }), /ticket\.craete/);
  const { body, calls } = await send("POST /tickets", { settings: { off: ["ticket.create"] } });
  assert.deepEqual([body.code, calls], ["request.wrong_method", []]);
});
