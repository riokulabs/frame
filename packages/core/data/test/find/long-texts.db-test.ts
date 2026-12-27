// How large the long texts of an answer can be, if code asks for a list without a limit.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, app, free, idOf, member, readsOf, sendingBy, model as usual } from "./support/desk.ts";

const [ticket, customer] = usual.collections;
const link = ticket?.fields.find(({ name }) => name === "customer");
assert.ok(ticket && customer && link);
const longText = (name: string) => ({ ...app(`fld_${name}`), name, type: "text", ...free }) as const;
const model: Model = {
  ...usual,
  collections: [
    { ...ticket, fields: [...ticket.fields, { ...link, id: "fld_payer", name: "payer" }, longText("body")] },
    {
      ...{ ...customer, fields: [...customer.fields, longText("story")] },
      pointedAtBy: [...customer.pointedAtBy, { collection: app("col_ticket"), field: app("fld_payer") }],
    },
  ],
};
const roles = {
  all: [readsOf("ticket", ["title", "customer", "payer", "body"]), readsOf("customer", ["name", "story"])],
  // The text of a ticket only if the ticket is red.
  some: [
    readsOf("ticket", ["title", "customer", "payer"]),
    readsOf("ticket", ["body"], (record) => record.team?.eq("red")),
    readsOf("customer", ["name"]),
  ],
};
const all = [member("all")];
const mostBytes = 16_000_000;
const tooLarge = (place: string) => ({
  ...{ code: "data.query_too_large", fields: [place] },
  message:
    `${place}: With this list, the answer would have more than 16000000 bytes in its fields of the type text. ` +
    'Go through all of them with "each", let the database work it out with "sum" or "count", or give a "limit" for the first ones.',
});
const [red, blue] = [20_001, 20_002];

async function openDesk(t: TestContext) {
  const desk = await coding(t, roles, model);
  await desk.saveIn(
    acme,
    [red, blue].map((number) => [number, { name: "Much" }] as const),
    "customer",
  );
  let next = 0;
  /** So many tickets with this text. */
  const add = (count: number, body: string, columns: object = {}) =>
    desk.database.transaction(acme, async ({ build, run, workspaceId }) => {
      const at = "2026-12-23 10:00:00";
      const always = { workspace_id: workspaceId, version: 1, edit_version: 1, created_at: at, updated_at: at };
      const rows = Array.from({ length: count }, () => {
        next += 1;
        return { ...always, id: idOf(next), status: "st_open", title: "a", team: "blue", body, ...columns };
      });
      // A server takes no message of any size.
      for (let from = 0; from < rows.length; from += 50) {
        await run(build.insertInto("ticket").values(rows.slice(from, from + 50)));
      }
    });
  return { ...desk, add };
}
/** How many bytes of text each statement gave, and how many rows. */
function sentBy() {
  const sent: { readonly rows: number; readonly bytes: number }[] = [];
  const watched = (session: Session) =>
    sendingBy(session, (async (query, shape) => {
      const found = await session.rows(query, shape);
      const texts = found.flatMap((row) => Object.values(row)).filter((value) => typeof value === "string");
      const long = texts.filter((value) => value.length > 100);
      sent.push({ rows: found.length, bytes: long.reduce((sum, value) => sum + Buffer.byteLength(value), 0) });
      return found;
    }) as Session["rows"]);
  return { sent, watched };
}

test(`${engine}: (S) long texts of 16,000,000 bytes come, over two lists, and one more is refused before it is sent`, async (t) => {
  const { asCode, add } = await openDesk(t);
  // Letters of two bytes. Counted as letters, they would be half as much.
  await add(250, "ä".repeat(20_000), { customer_id: idOf(red) });
  await add(249, "ä".repeat(12_000), { payer_id: idOf(red) });
  await add(1, "ä".repeat(11_999), { payer_id: idOf(red) });
  const texts = { select: ["body"] } as const;
  const ask = (data: DataAccess) =>
    data("customer").get(idOf(red), { select: [], include: { "ticket.customer": texts, "ticket.payer": texts } });
  await add(1, "aa", { payer_id: idOf(red) });
  const whole = sentBy();
  const found = (await asCode(all, ask, whole.watched)) as FoundRecord;
  const bodies = ["ticket.customer", "ticket.payer"].flatMap((name) =>
    (found[name] as { readonly records: readonly FoundRecord[] }).records.map(({ body }) => String(body)),
  );
  assert.equal(
    bodies.reduce((sum, body) => sum + Buffer.byteLength(body), 0),
    mostBytes,
  );
  assert.deepEqual(
    whole.sent.map(({ rows }) => rows),
    [1, 201, 250, 250, 201, 251, 251],
  );
  await add(1, "a", { payer_id: idOf(red) });
  const refused = sentBy();
  await assert.rejects(asCode(all, ask, refused.watched), tooLarge('include["ticket.payer"]'));
  // Of the second list, only the first 201 texts were sent.
  assert.deepEqual(refused.sent.slice(-2), [
    { rows: 201, bytes: 201 * 24_000 },
    { rows: 252, bytes: 0 },
  ]);
});

test(`${engine}: a short list is refused too, and a text counts with each record that brings it along`, async (t) => {
  const { asCode, add, saveIn } = await openDesk(t);
  await add(4, "a".repeat(4_000_000), { customer_id: idOf(blue) });
  await asCode(all, async (data) => {
    assert.equal((await data("ticket").find({ select: ["body"] })).records.length, 4);
  });
  await add(1, "a");
  await asCode(all, async (data) => {
    await assert.rejects(data("ticket").find({ select: ["body"] }), tooLarge("ticket"));
    // What nobody asks for does not count, and neither does a page.
    assert.equal((await data("ticket").find({ select: ["title"] })).records.length, 5);
    assert.equal((await data("ticket").find({ select: ["body"], limit: 200 })).records.length, 5);
    let seen = 0;
    for await (const { body } of data("ticket").each({ select: ["body"] })) {
      seen += String(body).length;
    }
    assert.equal(seen, 16_000_001);
  });
  await saveIn(acme, [[20_003, { name: "Long", story: "a".repeat(1_000_000) }]], "customer");
  const include = { customer: { select: ["story"] } } as const;
  const theirs = { select: ["title"], where: { customer: idOf(20_003) }, include } as const;
  await add(16, "", { customer_id: idOf(20_003) });
  await asCode(all, async (data) => {
    assert.equal((await data("ticket").find(theirs)).records.length, 16);
  });
  await add(1, "", { customer_id: idOf(20_003) });
  await asCode(all, async (data) => {
    await assert.rejects(data("ticket").find(theirs), tooLarge("include.customer"));
  });
});

test(`${engine}: (S) a text that somebody may not read does not count, so no error tells how long it is`, async (t) => {
  const { asCode, add } = await openDesk(t);
  await add(210, "a".repeat(80_000));
  await add(1, "b".repeat(1000), { team: "red" });
  const ask = (data: DataAccess) => data("ticket").find({ select: ["body"] });
  const { records } = await asCode([member("some")], ask);
  assert.deepEqual(
    [records.length, records.filter(({ restricted }) => restricted?.includes("body")).length],
    [211, 210],
  );
  await assert.rejects(asCode(all, ask), tooLarge("ticket"));
});
