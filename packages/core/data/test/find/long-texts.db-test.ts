// How large the long texts of an answer can be, and what of them leaves the database.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { engine, onceOf } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, app, free, idOf, member, readsOf, sendingBy, model as usual } from "./support/desk.ts";

const once = onceOf(test);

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
      pointedAtBy: [
        ...customer.pointedAtBy,
        { collection: app("col_ticket"), field: app("fld_payer"), inverse: "paid" },
      ],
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
const tooLarge = (place: string) => ({
  ...{ code: "data.query_too_large", fields: [place] },
  message:
    `${place}: With this list, the answer would have more than 16000000 bytes in its fields of the type text. ` +
    'Leave these fields out with "select", ask for fewer records with a smaller "limit", or go through them in code with "each".',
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
      const atOnce = Math.min(50, Math.max(1, Math.floor(8_000_000 / (body.length + 1))));
      for (let from = 0; from < rows.length; from += atOnce) {
        await run(build.insertInto("ticket").values(rows.slice(from, from + atOnce)));
      }
    });
  /** As another action that saves meanwhile. */
  const change = (id: string, body: string) =>
    desk.database.transaction(acme, ({ build, run, workspaceId }) =>
      run(
        build
          .updateTable("ticket")
          .set({ body, version: 2 })
          .where("workspace_id", "=", workspaceId)
          .where("id", "=", id),
      ),
    );
  return { ...desk, add, change };
}
/** What the database gave in all statements together, and how many bytes of long texts are in it. */
function sentBy() {
  const sent = { bytes: 0, values: new Set<unknown>() };
  const watched = (session: Session) =>
    sendingBy(session, (async (query, shape) => {
      const found = await session.rows(query, shape);
      const values = found.flatMap((row) => Object.values(row));
      sent.values = sent.values.union(new Set(values));
      const texts = values.filter((value) => typeof value === "string");
      sent.bytes += texts.reduce((sum, value) => sum + (value.length > 100 ? Buffer.byteLength(value) : 0), 0);
      return found;
    }) as Session["rows"]);
  return { sent, watched };
}
const bodies = { select: ["body"] } as const;

once(
  `${engine}: (S) S-050 no list makes the database send more texts than its limit, and none that is hidden`,
  async (t) => {
    const { asCode, add } = await openDesk(t);
    await add(100, "a".repeat(1_000_000));
    for (const way of ["find", "page"] as const) {
      const { sent, watched } = sentBy();
      const ask = (data: DataAccess): Promise<unknown> =>
        way === "find" ? data("ticket").find(bodies) : data("ticket").page({ ...bodies, limit: 200 });
      await assert.rejects(asCode(all, ask, watched), tooLarge("ticket"));
      assert.ok(sent.bytes <= 1_000_000, `${sent.bytes} bytes for ${way}`);
    }
    await add(1500, "b".repeat(100_000));
    await add(1, "short");
    await add(1, "c".repeat(1000), { team: "red" });
    const { sent, watched } = sentBy();
    const records = await asCode([member("some")], (data) => data("ticket").find(bodies), watched);
    assert.deepEqual(
      [records.length, records.filter(({ restricted }) => restricted?.includes("body")).length],
      [1602, 1601],
    );
    assert.equal(sent.bytes, 1000);
    assert.deepEqual([sent.values.has("short"), sent.values.has(5), sent.values.has(100_000)], [false, false, false]);
  },
);

once(
  `${engine}: S-050 in a list of short and long texts, each record has its own, also if somebody changes one meanwhile`,
  async (t) => {
    const { asCode, add, change } = await openDesk(t);
    const textOf = (number: number) => `${number} "ä"\n`.repeat(number % 3 === 0 ? 3000 : number % 3);
    for (let number = 1; number <= 40; number += 1) {
      await add(1, textOf(number), { customer_id: idOf(red) });
    }
    const own = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [idOf(index + 1), textOf(index + 1)]));
    const include = { tickets: { ...bodies, sort: ["-id"] } } as const;
    const both = async (data: DataAccess) => [
      (await data("ticket").page({ ...bodies, limit: 200 })).records,
      ((await data("customer").get(idOf(red), { select: [], include })) as FoundRecord)["tickets"],
    ];
    const [page, brought] = await asCode(all, both);
    const textsIn = (records: readonly FoundRecord[]) => Object.fromEntries(records.map(({ id, body }) => [id, body]));
    assert.deepEqual(textsIn(page as readonly FoundRecord[]), own);
    assert.deepEqual(textsIn(brought as readonly FoundRecord[]), own);

    // Between the statement with the sizes and the one with the long texts, another action saves a new text.
    const sized = Promise.withResolvers<void>();
    const changed = sized.promise.then(() => change(idOf(3), "new".repeat(5000)));
    let tries = 0;
    const { records } = await asCode(
      all,
      (data) => {
        tries += 1;
        return data("ticket").page({ ...bodies, limit: 200 });
      },
      (session) =>
        sendingBy(session, (async (query, shape) => {
          const found = await session.rows(query, shape);
          sized.resolve();
          await changed;
          return found;
        }) as Session["rows"]),
    );
    assert.equal(tries, 2);
    assert.deepEqual(textsIn(records), { ...own, [idOf(3)]: "new".repeat(5000) });
  },
);

once(
  `${engine}: S-050 a record with more text than the limit can be read by itself, and "each" goes past it`,
  async (t) => {
    const { asCode, add } = await openDesk(t);
    await add(3, "a");
    // In JSON, each quote takes two bytes. MariaDB takes no statement of more than 16 MB.
    await add(1, '"'.repeat(9_000_000));
    await add(3, "c");
    await asCode(all, async (data) => {
      assert.equal(String((await data("ticket").get(idOf(4), { ...bodies, include: {} })).body).length, 9_000_000);
      const seen: string[] = [];
      for await (const { id, body } of data("ticket").each(bodies)) {
        seen.push(`${Number(id.slice(-12))} ${String(body).length}`);
      }
      assert.deepEqual(seen, ["1 1", "2 1", "3 1", "4 9000000", "5 1", "6 1", "7 1"]);
    });
  },
);

test(`${engine}: a text counts as in JSON, and with each record that brings it along`, async (t) => {
  const { asCode, add, saveIn } = await openDesk(t);
  // The first one is free. In JSON, each quote takes two bytes.
  await add(3, '"'.repeat(4_000_000));
  await asCode(all, async (data) => {
    assert.equal((await data("ticket").find(bodies)).length, 3);
  });
  await add(1, "a");
  await assert.rejects(
    asCode(all, (data) => data("ticket").find(bodies)),
    tooLarge("ticket"),
  );
  await saveIn(acme, [[20_003, { name: "Long", story: "a".repeat(1_000_000) }]], "customer");
  const include = { customer: { select: ["story"] } } as const;
  const theirs = { select: ["title"], where: { customer: idOf(20_003) }, include } as const;
  await add(16, "", { customer_id: idOf(20_003) });
  await asCode(all, async (data) => {
    assert.equal((await data("ticket").find(theirs)).length, 16);
  });
  await add(1, "", { customer_id: idOf(20_003) });
  await assert.rejects(
    asCode(all, (data) => data("ticket").find(theirs)),
    tooLarge("include.customer"),
  );
});
