// Reading over REST (RFC 37 rules 22 to 26).
import assert from "node:assert/strict";
import { test } from "node:test";
import { id, json, page, Refused, read, refusal } from "./support/reading.ts";

test("RFC 37 rules 17 to 22: a list is asked for in the address", async () => {
  const query = [
    ["filter[status]", "open"],
    ["select", "number"],
    ["sort", "-number"],
    ["limit", "5"],
  ] as const;
  const { asked, ...answer } = await read("GET /tickets", { query });
  assert.deepEqual(answer, { status: 200, headers: json, body: page, route: "/api/v1/tickets" });
  const where = { and: [{ field: "status", op: "eq", value: "open" }] };
  assert.deepEqual(asked, [{ from: "ticket", where, select: ["number"], sort: ["-number"], limit: 5 }]);
  assert.deepEqual((await read("HEAD /csat/answers")).asked, [{ from: "csat.answer" }]);
});

test("RFC 37 rule 22: only with a next page there is a link, with the same question and the workspace", async () => {
  const query = [
    ["filter[status]", "a&b"],
    ["after", "old"],
    ["limit", "5"],
  ] as const;
  const { headers, body } = await read("GET /tickets", { query, page: { ...page, more: true, next: "9f2c.k3+x" } });
  const link = "/w/acme/api/v1/tickets?filter%5Bstatus%5D=a%26b&limit=5&after=9f2c.k3%2Bx";
  assert.deepEqual(headers, { ...json, Link: `<${link}>; rel="next"` });
  assert.equal(body.next, "9f2c.k3+x");
});

test("RFC 37 rules 23 and 24: a document gives the same with QUERY and with POST, and has no link", async () => {
  const body = { where: { field: "email", op: "eq", value: "ana@example.com" }, include: { requester: {} } };
  const next = { ...page, more: true, next: "9f2c" };
  const [one, other] = [
    await read("QUERY /tickets", { body, page: next }),
    await read("POST /tickets/.query", { body, page: next }),
  ];
  assert.deepEqual(one, {
    status: 200,
    headers: json,
    body: next,
    route: "/api/v1/tickets",
    asked: [{ ...body, from: "ticket" }],
  });
  assert.deepEqual(other, { ...one, route: "/api/v1/tickets/.query" });
});

test("RFC 37 rule 23: a document has no `from`, and nothing stands behind the ?", async () => {
  for (const at of ["QUERY /tickets", "POST /tickets/.query"]) {
    for (const from of ["ticket", "customer"]) {
      assert.deepEqual(await refusal(at, { body: { from } }), ["input.invalid", ["from"], 0]);
    }
    assert.deepEqual(await refusal(at, { body: {}, query: [["limit", "200"]] }), ["request.invalid", undefined, 0]);
    for (const text of ["null", "[]", "5", '"a"']) {
      assert.deepEqual(await refusal(at, { text }), ["request.invalid", undefined, 0]);
    }
    // Without a body, an action gets an empty input. A question is refused.
    assert.deepEqual(await refusal(at), ["request.invalid", ["Body"], 0]);
    assert.deepEqual(await refusal(at, { body: {}, type: "text/plain" }), ["request.invalid", undefined, 0]);
  }
});

test("RFC 37 rule 26: one record is the body itself, with its version", async () => {
  const record = { id, version: 8, restricted: ["number"] };
  const query = [
    ["select", "subject,number"],
    ["strong", "true"],
  ] as const;
  const answer = await read(`GET /tickets/${id}`, { query, page: { records: [record], more: false } });
  const where = { field: "id", op: "eq", value: id };
  assert.deepEqual(answer, {
    ...{ status: 200, headers: { ...json, ETag: '"8"' }, body: record, route: "/api/v1/tickets/{id}" },
    asked: [{ from: "ticket", select: ["subject", "number"], strong: true, where, limit: 1 }],
  });
  for (const name of ["limit", "filter[status]", "after", "include"]) {
    assert.deepEqual(await refusal(`GET /tickets/${id}`, { query: [[name, "1"]] }), ["request.invalid", [name], 0]);
  }
  assert.deepEqual(await refusal(`GET /tickets/${id}`, { query: [["strong", "yes"]] }), [
    "request.invalid",
    ["strong"],
    1,
  ]);
});

test("RFC 27 rule 11: who may not read a collection hears nothing about its fields, however wrong the address", async () => {
  const denied = new Refused({ code: "access.denied" });
  for (const at of ["GET /tickets", `GET /tickets/${id}`]) {
    for (const [name, value] of [
      ["select", "nothing"],
      ["select", "email"],
      ["strong", "yes"],
      ...(at === "GET /tickets" ? [["filter[email]", "a"] as const, ["filter[number][lt]", "x"] as const] : []),
    ] as const) {
      const query = [[name, value]] as const;
      assert.deepEqual((await read(at, { query, throws: denied })).body, { code: "access.denied" }, `${at} ${name}`);
    }
  }
  // Whoever may read it is told what is wrong, and the question that finds this out can never be answered.
  const { body, asked } = await read("GET /tickets", { query: [["filter[email]", "a"]] });
  assert.deepEqual(
    [body.code, body.fields, asked],
    ["request.invalid", ["filter[email]"], [{ from: "ticket", limit: 0 }]],
  );
  await assert.rejects(read("GET /tickets", { query: [["strong", "yes"]], throws: new Error("secret") }), /secret/);
});

test("RFC 37 rule 26: no record, a hidden one and what is no ID give the same answer", async () => {
  const none = await read(`GET /tickets/${id}`, { page: { records: [], more: false } });
  assert.deepEqual([none.body, none.route, none.asked.length], [{ code: "data.not_found" }, "/api/v1/tickets/{id}", 1]);
  for (const wrong of ["ana@example.com", "5", id.toUpperCase()]) {
    const { status, headers, body, route, asked } = await read(`GET /tickets/${wrong}`);
    assert.deepEqual({ status, headers, body }, { status: none.status, headers: none.headers, body: none.body });
    assert.ok(!route?.includes(wrong));
    assert.equal(asked.length, 0);
  }
});

test("RFC 37 rules 22 and 25: a refusal of find has the names of the address, and the pattern as its route", async () => {
  const query = [["filter[status]", "ana@example.com"]] as const;
  const throws = new Refused({ code: "input.invalid", message: "where.and[0].value", fields: ["where.and[0].value"] });
  const simple = await read("GET /tickets", { query, throws });
  assert.deepEqual(
    [simple.body.code, simple.body.fields, simple.route],
    ["request.invalid", ["filter[status]"], "/api/v1/tickets"],
  );
  for (const at of ["QUERY /tickets", "POST /tickets/.query"]) {
    const { body, route } = await read(at, { body: { where: "ana@example.com" }, throws });
    assert.deepEqual([body.code, body.fields], ["input.invalid", ["where.and[0].value"]]);
    assert.ok(route?.startsWith("/api/v1/tickets") && !route.includes("ana"));
  }
  for (const code of ["access.field_not_readable", "data.query_too_large", "access.denied"]) {
    for (const at of ["GET /tickets", "QUERY /tickets", `GET /tickets/${id}`]) {
      const sent = { throws: new Refused({ code }), ...(at.startsWith("QUERY") ? { body: {} } : {}) };
      assert.equal((await refusal(at, sent))[0], code);
    }
  }
  await assert.rejects(read("GET /tickets", { throws: new Error("secret") }), /secret/);
});
