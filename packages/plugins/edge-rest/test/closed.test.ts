// A collection whose reading is off (RFC 37 rule 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { read, refusal } from "./support/reading.ts";

const off = ["customer.read"];
const below = (name: string, inside: unknown) => ({ include: { [name]: inside } });

test("RFC 37 rule 7: a relation to a collection that is off is refused like one that is not there", async () => {
  // Each question has %, once for the relation to what is off, and once for a name that is nowhere.
  const cases: [name: string, question: (name: string) => unknown][] = [
    ["requester", (name) => below(name, {})],
    ["requester", (name) => below(name, { select: ["number"] })],
    ["requester", (name) => below(name, 5)],
    ["author", (name) => below("message.ticket", below(name, {}))],
    ["requester", (name) => below("message.ticket", below("ticket", below(name, {})))],
    // Through the core, which the edge knows only from the relations that lead there.
    ["customer.owner", (name) => below("lead", below(name, {}))],
    ["requester", (name) => below("lead", below("ticket.lead", below(name, {})))],
    ["requester", (name) => ({ sort: ["number", `${name}.number`] })],
    ["requester", (name) => ({ sort: [`-${name}.number`] })],
    ["author", (name) => below("message.ticket", { sort: [`${name}.number`] })],
  ];
  for (const [name, question] of cases) {
    const nobody = name.includes(".") ? "nobody.owner" : "nobody";
    const [closed, missing] = [question(name), question(nobody)].map((body) => read("QUERY /tickets", { body, off }));
    const [one, other] = [await closed, await missing];
    assert.equal(one?.body.code, "input.invalid", JSON.stringify(question(name)));
    assert.equal(JSON.stringify(one?.body), JSON.stringify(other?.body).replaceAll(nobody, name));
    assert.equal((await read("QUERY /tickets", { body: question("requester") })).asked.length, 1);
  }
  const query = [["sort", "requester.number"]] as const;
  assert.deepEqual(await refusal("GET /tickets", { query, off }), ["request.invalid", ["sort"], 1]);
  assert.equal((await read("GET /tickets", { query })).status, 200);
});

test("RFC 37 rule 7: what goes over no closed relation stays as it was sent", async () => {
  const where = { relation: "requester", some: { field: "number", op: "eq", value: 5 } };
  const body = {
    ...{ where, select: ["requester"], sort: ["csat.score"] },
    ...below("message.ticket", { where, sort: ["-number"], ...below("ticket", { select: ["id"] }) }),
  };
  assert.deepEqual((await read("QUERY /tickets", { body, off })).asked, [{ ...body, from: "ticket" }]);
  assert.equal((await read("GET /customers", { off })).body.code, "request.unknown_address");
});

test("RFC 37 rule 7: looking for a closed relation never fails, however the question looks", async () => {
  const deep = (levels: number) => {
    let question: unknown = {};
    for (let level = 0; level < levels; level += 1) {
      question = below(level % 2 === 0 ? "ticket" : "message.ticket", question);
    }
    return question;
  };
  for (const include of [5, null, [], "a", { requester: null }, { nobody: { include: 5 } }]) {
    assert.equal(await read("QUERY /tickets", { body: { include }, off }).then(({ asked }) => asked.length), 1);
  }
  assert.deepEqual(
    await refusal("QUERY /tickets", { body: { sort: [5, null, "-", ""] }, off }).catch(() => "find"),
    "find",
  );
  for (const levels of [4, 1_000]) {
    const [code, , calls] = await refusal("QUERY /tickets", { body: deep(levels), off });
    assert.deepEqual([code, calls], ["data.query_too_large", 1]);
  }
});
