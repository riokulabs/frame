// What happened to one record, over REST (RFC 37 rules 44 to 47).
import assert from "node:assert/strict";
import { test } from "node:test";
import { id, json, Refused, read, refusal } from "./support/reading.ts";

const one = `GET /tickets/${id}/.history`;
const other = id.replace(/5$/u, "6");
const entry = (field: string, old: unknown, now: unknown) => ({
  ...{ at: "2026-12-26T08:00:00.000Z", version: 7, kind: "update", action: "ticket.update", cause: "request" },
  ...{ by: { kind: "member", member: id }, kept: true, fields: [{ field, old, new: now }] },
});

test("the entries are asked for by the ID, and a link leads to the older ones with the same limit", async () => {
  const query = [
    ["limit", "2"],
    ["before", "9"],
  ] as const;
  const page = { entries: [entry("number", 1, 2)], more: true, next: 7 };
  const { asked, ...answer } = await read(one, { query, page });
  const link = `/w/acme/api/v1/tickets/${id}/.history?limit=2&before=7`;
  assert.deepEqual(answer, {
    ...{ status: 200, headers: { ...json, Link: `<${link}>; rel="next"` }, body: page },
    route: "/api/v1/tickets/{id}/.history",
  });
  assert.deepEqual(asked, [{ collection: "ticket", id, limit: 2, before: 9 }]);
  const last = await read(one, { page: { entries: [], more: false } });
  assert.deepEqual([last.headers, last.asked], [json, [{ collection: "ticket", id }]]);
});

test("(S) what is wrong in the address is refused before any record is asked for", async () => {
  const cases: readonly [query: [string, string][], fields: string[]][] = [
    ...["1.5", "x", "", "+5", "05", "9007199254740993"].map((text): [[string, string][], string[]] => [
      [["limit", text]],
      ["limit"],
    ]),
    [[["before", "x"]], ["before"]],
    [[["after", "1"]], ["after"]],
    [
      [
        ["limit", "2"],
        ["limit", "3"],
      ],
      ["limit"],
    ],
  ];
  for (const [query, fields] of cases) {
    assert.deepEqual(await refusal(one, { query }), ["request.invalid", fields, 0], JSON.stringify(query));
  }
  // Which numbers are good, the framework says, and it looks at no record before that.
  const throws = new Refused({ code: "input.invalid", message: "limit: from 1 to 100.", fields: ["limit"] });
  assert.deepEqual(await refusal(one, { query: [["limit", "101"]], throws }), ["request.invalid", ["limit"], 1]);
});

test("(S) a refusal keeps its code, and a fault is no answer", async () => {
  for (const code of ["data.not_found", "access.denied"]) {
    assert.deepEqual(await refusal(one, { throws: new Refused({ code }) }), [code, undefined, 1]);
  }
  const fault = new Error("marked");
  await assert.rejects(read(one, { throws: fault }), fault);
});

test("(S) a link to a collection whose reading is off is unavailable, and the others stay", async () => {
  const page = {
    entries: [
      entry("requester", id, other),
      entry("requester", null, id),
      entry("lead", id, other),
      entry("number", 1, 2),
    ],
    more: false,
  };
  const { body } = await read(one, { page, off: ["customer.read"] });
  const hidden = { unavailable: true };
  assert.deepEqual(
    body.entries.map(({ fields }: { fields: { old: unknown; new: unknown }[] }) => [fields[0]?.old, fields[0]?.new]),
    [
      [hidden, hidden],
      [null, hidden],
      [id, other],
      [1, 2],
    ],
  );
  // Nothing is said of values that are not kept.
  const lost = { ...entry("requester", id, other), kept: false, fields: [{ field: "requester" }] };
  assert.deepEqual((await read(one, { page: { entries: [lost], more: false }, off: ["customer.read"] })).body.entries, [
    lost,
  ]);
});
