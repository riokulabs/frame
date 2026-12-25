// The help desk of the guides answers over REST, from a real request to a real answer, with its records in memory.
// Its people are made up, and live in these tests alone: a real app has no way yet to say who asks.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { ana, atFreePort, failureIn, forAll, type Sent, sender, tom } from "./support/help-desk/client.ts";
import { mia, personOf, toms } from "./support/help-desk/help-desk.ts";
import { startHelpDesk } from "./support/help-desk/start.ts";

const { port, started: helpDesk } = await atFreePort((free) => startHelpDesk(free));
after(() => helpDesk.stop());
const send = sender(port);
const ticket = { subject: "Die Tür schließt nicht 🚪", priority: "high", requester: mia };
/** All records, so that a change of any of them is seen. */
const recordsNow = () => structuredClone(helpDesk.kept);

test("S-043: a person opens a ticket over REST, and it is kept as it was sent", async () => {
  const before = recordsNow();
  const { status, headers, text } = await send({ body: ticket, headers: ana });
  const { id, ...others } = JSON.parse(text);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(others, { version: 1 });
  assert.equal(status, 201);
  assert.deepEqual(headers, {
    ...{ ...forAll, "content-type": "application/json", etag: '"1"', location: `/api/v1/tickets/${id}` },
  });
  const saved = { ...ticket, collection: "ticket", id, version: 1, status: "open", createdBy: personOf("ana")?.member };
  assert.deepEqual(helpDesk.kept, [...before, saved]);
});

test("an action of its own has an address too, and one without an output answers with nothing", async () => {
  const before = recordsNow();
  const body = { name: "Zoë", email: "Zoe@Example.com" };
  const { status, headers, text } = await send({ path: "/api/v1/customers/register", body, headers: ana });
  assert.deepEqual({ status, headers, text }, { status: 204, headers: forAll, text: "" });
  assert.equal(helpDesk.kept.length, before.length + 1);
  const { name, email }: Partial<Record<string, unknown>> = helpDesk.kept.at(-1) ?? {};
  assert.deepEqual({ name, email }, { name: "Zoë", email: "zoe@example.com" });
});

test("the same request twice with one repeat key opens one ticket, and another request cannot use the key", async () => {
  const before = recordsNow();
  const headers = { ...ana, "Idempotency-Key": '"door"' };
  const [first, second] = [await send({ body: ticket, headers }), await send({ body: ticket, headers })];
  assert.deepEqual([first.status, second.status, second.text], [201, 201, first.text]);
  const other = await send({ body: { ...ticket, subject: "Window" }, headers });
  assert.deepEqual([other.status, failureIn(other.text)["code"]], [422, "request.key_reused"]);
  assert.equal(helpDesk.kept.length, before.length + 1);
});

async function linkCookie({ window } = helpDesk): Promise<string> {
  const link = /http:\S+/.exec(window)?.[0] ?? assert.fail(window);
  const { headers } = await fetch(link, { redirect: "manual" });
  return headers.get("set-cookie")?.split(";")[0] ?? assert.fail();
}

const refusals: Readonly<Record<string, [sent: Sent, status: number, body: object, more?: object]>> = {
  "no right to it": [{ body: ticket, headers: tom }, 403, { title: "You may not do this.", code: "access.denied" }],
  "a wrong input": [
    { body: { subject: "a", priority: "urgent" }, headers: ana },
    422,
    {
      ...{ title: "The input does not fit the action.", code: "input.invalid", fields: ["priority", "requester"] },
      faults: [
        { field: "priority", expected: 'one of these: "low", "normal", "high"' },
        { field: "requester", expected: "a value" },
      ],
    },
  ],
  "nobody, who has opened the link": [
    { body: ticket, headers: { Cookie: await linkCookie() } },
    401,
    { title: "Sign in, or send a token.", code: "auth.required" },
    { "www-authenticate": "Bearer" },
  ],
  "an unknown address": [
    { path: "/api/v1/ticket", body: ticket, headers: ana },
    404,
    { title: "There is nothing at this address.", code: "request.unknown_address" },
  ],
  "a customer who is not there": [
    { body: { ...ticket, requester: mia.replace(/.$/, "1") }, headers: ana },
    404,
    { title: "There is no such record: requester.", code: "data.not_found", fields: ["requester"] },
  ],
};
for (const [name, [sent, status, body, more]] of Object.entries(refusals)) {
  test(`refuses ${name}, and keeps nothing`, async () => {
    const before = recordsNow();
    const heard = await send(sent);
    assert.deepEqual(failureIn(heard.text), { ...body, status, retry: false });
    assert.equal(heard.status, status);
    assert.deepEqual(heard.headers, { ...forAll, "content-type": "application/problem+json", ...more });
    assert.deepEqual(helpDesk.kept, before);
  });
}

test("a page of another website opens no ticket, also with the token of a person", async () => {
  const before = recordsNow();
  const strangers = [
    { ...ana, Host: `example.com:${port}` },
    { ...ana, Origin: "https://example.com" },
    { ...ana, Origin: "null" },
    { Authorization: "Bearer nobody" },
    {},
  ];
  for (const headers of strangers) {
    const { status, text } = await send({ body: ticket, headers });
    assert.deepEqual([status, text], [200, "ready"], JSON.stringify(headers));
  }
  assert.deepEqual(helpDesk.kept, before);
});

test("S-043: each person reads over REST what they may read, and hears nothing of the rest", async (t) => {
  const { port: own, started: desk } = await atFreePort((free) => startHelpDesk(free));
  t.after(() => desk.stop());
  const sendThere = sender(own);
  const opened = await sendThere({ body: { ...ticket, priority: "low" }, headers: ana });
  const { id } = JSON.parse(opened.text);
  const read = async (path: string, headers: Sent["headers"] = ana) => {
    const heard = await sendThere({ method: "GET", path: `/api/v1/${path}`, headers });
    return { ...heard, body: JSON.parse(heard.text) };
  };
  const json = { ...forAll, "content-type": "application/json" };
  const refused = async (path: string, headers: Sent["headers"]) => {
    const { status, headers: answered, text } = await read(path, headers);
    const others = failureIn(text);
    assert.equal(answered["content-type"], "application/problem+json");
    assert.equal(status, others.status);
    return others;
  };
  const always = { version: 1, resolution: null, status: "open" };
  const ofTom = { ...always, id: toms, subject: "The light is broken", priority: "high", requester: mia };
  const ofAna = { ...always, id, subject: ticket.subject, priority: "low", requester: mia };

  await t.test("Ana gets all tickets, also the one that she just opened", async () => {
    const { status, headers, body } = await read("tickets");
    assert.deepEqual([status, headers, body], [200, json, { records: [ofTom, ofAna], more: false }]);
  });
  await t.test("one ticket comes with its version, at the address that its author got", async () => {
    const { status, headers, body } = await read(String(opened.headers.location).replace("/api/v1/", ""));
    assert.deepEqual([status, headers, body], [200, { ...json, etag: '"1"' }, ofAna]);
  });
  await t.test("a filter leaves out what does not fit", async () => {
    assert.deepEqual((await read("tickets?filter[status]=open")).body.records, [ofTom, ofAna]);
    assert.deepEqual((await read("tickets?filter[status]=closed")).body.records, []);
    assert.deepEqual((await read("tickets?filter[priority]=low")).body.records, [ofAna]);
  });
  await t.test("Tom gets his own ticket alone, without what he may not see", async () => {
    const { priority, ...open } = ofTom;
    const seen = { ...open, requester: { unavailable: true }, restricted: ["priority"] };
    const list = await read("tickets", tom);
    assert.deepEqual([list.status, list.body], [200, { records: [seen], more: false }]);
    const one = await read(`tickets/${toms}`, tom);
    assert.deepEqual([one.status, one.headers.etag, one.body], [200, '"1"', seen]);
    for (const { text } of [list, one]) {
      assert.ok(!text.includes(priority) && !text.includes(mia), text);
    }
  });
  await t.test("the ticket of somebody else is for Tom as one that nobody has", async () => {
    const [other, none] = [
      await refused(`tickets/${id}`, tom),
      await refused(`tickets/${toms.replace(/.$/, "f")}`, tom),
    ];
    assert.deepEqual(other, { title: "There is no such record.", status: 404, code: "data.not_found", retry: false });
    assert.deepEqual(none, other);
  });
  await t.test("Tom learns nothing by a filter, and nothing of the customers", async () => {
    for (const value of ["high", "low"]) {
      assert.deepEqual(await refused(`tickets?filter[priority]=${value}`, tom), {
        ...{ title: "You may not read a field of this filter everywhere.", status: 403 },
        ...{ code: "access.field_not_readable", retry: false },
      });
    }
    for (const path of ["customers", `customers/${mia}`]) {
      assert.deepEqual(await refused(path, tom), {
        ...{ title: "There is no such collection, or you may not read it.", status: 403 },
        ...{ code: "access.denied", retry: false },
      });
    }
  });
  await t.test("nobody reads nothing", async () => {
    const { code, status } = await refused("tickets", { Cookie: await linkCookie(desk) });
    assert.deepEqual([code, status], ["auth.required", 401]);
  });
});

test("after its stop, nothing is open", async () => {
  const { started: other } = await atFreePort((free) => startHelpDesk(free));
  await other.stop();
  const address = /http:\/\/localhost:\d+/.exec(other.window)?.[0] ?? assert.fail();
  await assert.rejects(fetch(address), { message: "fetch failed" });
});
