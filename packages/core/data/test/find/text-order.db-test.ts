// A list by a text stands in the order that people expect: capital letters and accents do not count (RFC 28 rules 16, 21,
// 24, 26 and 27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fold } from "@unpublished/conditions";
import type { FoundRecord } from "@unpublished/contracts";
import { engine } from "../support/database.ts";
import { acme, birch, idOf, member, numbersOf, readsOf } from "./support/desk.ts";
import { asker, deskFor, foldsOf, names } from "./support/texts.ts";

const words = [
  [1, { subject: "Zebra" }],
  [2, { subject: "apple" }],
  [3, { subject: "\u00c4pfel" }],
  [4, { subject: null }],
  [5, { subject: "Apple" }],
] as const;

test(`${engine}: RFC 28 rule 21: capital letters and accents do not count, up and down, in pages of one`, async (t) => {
  const { save, list, pages } = await deskFor(t);
  await save(words);
  // The ID decides between "apple" and "Apple".
  assert.deepEqual(await list(["subject"]), [4, 3, 2, 5, 1]);
  assert.deepEqual(await list(["-subject"]), [1, 5, 2, 3, 4]);
  assert.deepEqual(await pages(["subject"]), [4, 3, 2, 5, 1]);
  assert.deepEqual(await pages(["-subject"]), [1, 5, 2, 3, 4]);
  assert.deepEqual(await list(["subject"], { offset: 1, limit: 2 }), [3, 2]);
  assert.deepEqual(await list(["-subject"], { offset: 3, limit: 2 }), [3, 4]);
});

test(`${engine}: RFC 28 rule 21: a unique text does not stand alone in the order either`, async (t) => {
  const { save, list, pages } = await deskFor(t);
  await save([
    [1, { code: "x1", subject: "b" }],
    [2, { code: "X1", subject: "a" }],
    [3, { code: null, subject: "d" }],
    [4, { code: null, subject: "c" }],
    [5, { code: "A9", subject: "e" }],
  ]);
  for (const [sort, expected] of [
    [["code"], [3, 4, 5, 1, 2]],
    [["-code"], [2, 1, 5, 4, 3]],
    [
      ["code", "subject"],
      [4, 3, 5, 2, 1],
    ],
    [
      ["-code", "subject"],
      [2, 1, 5, 4, 3],
    ],
  ] as const) {
    assert.deepEqual(await list([...sort]), expected, sort.join());
    assert.deepEqual(await pages([...sort]), expected, sort.join());
  }
});

test(`${engine}: RFC 28 rules 21 and 24: equal and empty ones over the edge of a page come once`, async (t) => {
  const { save, pages } = await deskFor(t);
  const texts = ["same", null, "S\u00e4me", null, "SAME", null, "", "zoo"];
  await save(texts.map((subject, index) => [index + 1, { subject }]));
  for (const limit of [1, 2, 3, 4]) {
    assert.deepEqual(await pages(["subject"], limit), [2, 4, 6, 7, 1, 3, 5, 8], String(limit));
    assert.deepEqual(await pages(["-subject"], limit), [8, 5, 3, 1, 7, 6, 4, 2], String(limit));
    assert.deepEqual(await pages(["subject", "-id"], limit), [6, 4, 2, 7, 5, 3, 1, 8], String(limit));
  }
});

test(`${engine}: RFC 28 rule 16: a record without a row of folded forms stands among the empty ones`, async (t) => {
  const { database, save, list, pages } = await deskFor(t);
  await save([...words, [6, { subject: "mouse" }]]);
  await database.transaction(acme, ({ build, run }) =>
    run(build.deleteFrom(foldsOf("ticket")).where("workspace_id", "=", acme).where("id", "=", idOf(6))),
  );
  assert.deepEqual(await list(["subject"]), [4, 6, 3, 2, 5, 1]);
  assert.deepEqual(await list(["-subject"]), [1, 5, 2, 3, 6, 4]);
  assert.deepEqual(await pages(["subject"]), [4, 6, 3, 2, 5, 1]);
  assert.deepEqual(await pages(["-subject"]), [1, 5, 2, 3, 6, 4]);
});

test(`${engine}: RFC 28 rule 16: that also holds for a text that is required`, async (t) => {
  const { database, save, pages } = await deskFor(t);
  const customers = [
    [11, { name: "Zoe" }],
    [12, { name: "anna" }],
    [13, { name: "Mia" }],
  ] as const;
  await save(customers, "customer");
  await database.transaction(acme, ({ build, run }) =>
    run(build.deleteFrom(foldsOf("customer")).where("workspace_id", "=", acme).where("id", "=", idOf(13))),
  );
  assert.deepEqual(await pages(["name"], 1, { from: "customer" }), [13, 12, 11]);
  assert.deepEqual(await pages(["-name"], 1, { from: "customer" }), [11, 12, 13]);
});

test(`${engine}: RFC 28 rule 24: after a mark, the list goes on where the text of the last record was`, async (t) => {
  const { database, find, save } = await deskFor(t);
  await save(words);
  const question = { sort: ["subject"], limit: 3 };
  const { records, next: after } = await find(asker, question);
  assert.deepEqual(numbersOf(records), [4, 3, 2]);
  await database.transaction(acme, async ({ build, run }) => {
    for (const [table, subject] of [
      ["ticket", "Zoo"],
      [foldsOf("ticket"), "zoo"],
    ] as const) {
      await run(build.updateTable(table).set({ subject }).where("workspace_id", "=", acme).where("id", "=", idOf(2)));
    }
  });
  assert.deepEqual(numbersOf((await find(asker, { ...question, after })).records), [5, 1, 2]);
});

test(`${engine}: RFC 28 rules 21 and 26: a list by the name of a related record, of two of them, and of a member`, async (t) => {
  const { save, list, pages } = await deskFor(t);
  const customers = [
    [11, { name: "Zoe", rank: "b" }],
    [12, { name: "\u00c4nne", rank: "B" }],
    [13, { name: "anna", rank: "A" }],
  ] as const;
  await save(customers, "customer");
  const person = { kind: "person", state: "active" };
  await save(
    [
      [21, { name: "M\u00fcller" }, person],
      [22, { name: "mulder" }, person],
    ],
    "sys_member",
  );
  const links = (customer: number, backup: number, keeper?: number) => ({
    ...{ customer_id: idOf(customer), backup_id: idOf(backup) },
    ...(keeper && { keeper_id: idOf(keeper) }),
  });
  await save([
    [1, { subject: "b" }, links(11, 12, 21)],
    [2, { subject: "a" }, links(12, 11, 22)],
    [3, { subject: "C" }, links(13, 11)],
    // One that is gone.
    [4, { subject: "c" }, links(99, 13)],
  ]);
  for (const [sort, expected] of [
    [["customer.name"], [4, 3, 2, 1]],
    [["-customer.name"], [1, 2, 3, 4]],
    [
      ["customer.rank", "customer.name"],
      [4, 3, 2, 1],
    ],
    [
      ["backup.name", "subject"],
      [4, 1, 2, 3],
    ],
    [
      ["backup.name", "-customer.name"],
      [4, 1, 2, 3],
    ],
    [["keeper.name"], [3, 4, 2, 1]],
  ] as const) {
    assert.deepEqual(await list([...sort]), expected, sort.join());
    assert.deepEqual(await pages([...sort]), expected, sort.join());
  }
});

test(`${engine}: RFC 28 rule 21: records that come along stand in the order of their texts, each with its own`, async (t) => {
  const { find, save } = await deskFor(t);
  const customers = [
    [11, { name: "Zoe" }],
    [12, { name: "Anna" }],
  ] as const;
  await save(customers, "customer");
  const of = (customer: number) => ({ customer_id: idOf(customer) });
  await save([
    ...([
      [1, { subject: "Zebra" }, of(11)],
      [2, { subject: "apple" }, of(11)],
    ] as const),
    ...([
      [3, { subject: "\u00c4pfel" }, of(11)],
      [4, { subject: "Mouse" }, of(12)],
    ] as const),
    ...([
      [5, { subject: null }, of(12)],
      [6, { subject: "Apple" }, of(12)],
    ] as const),
  ]);
  for (const [sort, expected] of [
    [
      ["subject"],
      [
        [3, 2],
        [5, 6],
      ],
    ],
    [
      ["-subject"],
      [
        [1, 2],
        [4, 6],
      ],
    ],
  ] as const) {
    const include = { "ticket.customer": { select: ["subject"], sort, limit: 2 } };
    const { records } = await find(asker, { from: "customer", sort: ["id"], include });
    const brought = records.map((record) => (record["ticket.customer"] as { records: FoundRecord[] }).records);
    assert.deepEqual(brought.map(numbersOf), expected, sort.join());
  }
});

test(`${engine}: RFC 28 rule 26: (S) the order tells nothing of a hidden name, or of another workspace`, async (t) => {
  const isOpen = (record: { rank?: { eq(value: string): unknown } }) => record.rank?.eq("open");
  const { save, list } = await deskFor(t, [readsOf("ticket", names), readsOf("customer", ["name", "rank"], isOpen)]);
  await save(
    [
      [11, { name: "Zoe", rank: "open" }],
      [12, { name: "Anna", rank: "hidden" }],
      [13, { name: "Tom", rank: "hidden" }],
    ],
    "customer",
  );
  await save([[14, { name: "Aaron", rank: "open" }]], "customer", birch);
  await save([15, 13, 11, 12, 14].map((customer, index) => [index + 1, {}, { customer_id: idOf(customer) }]));
  // Only Zoe can be read. All others are as if there were none, whatever they are called.
  assert.deepEqual(await list(["customer.name"]), [1, 2, 4, 5, 3]);
  assert.deepEqual(await list(["-customer.name"]), [3, 5, 4, 2, 1]);
});

test(`${engine}: RFC 27 rule 13: (S) nobody sorts by a text that is hidden on some records, also not by that of a member`, async (t) => {
  const isFirst = (record: { id?: { eq(value: string): unknown } }) => record.id?.eq(idOf(1));
  const { find } = await deskFor(t, [
    ...[readsOf("ticket", ["code", "keeper", "customer"]), readsOf("ticket", ["subject"], isFirst)],
    ...[readsOf("core.member", []), readsOf("core.member", ["name"], isFirst), readsOf("customer", ["rank"])],
  ]);
  for (const [from, name] of [
    ["ticket", "subject"],
    ["ticket", "keeper.name"],
    ["ticket", "customer.name"],
    ["core.member", "name"],
  ] as const) {
    for (const sort of [[name], ["id", `-${name}`]]) {
      const refused = { code: "access.field_not_readable", fields: [name] };
      await assert.rejects(find(asker, { from, sort }), refused, `${from} ${sort}`);
    }
  }
});

test(`${engine}: RFC 28 rules 24 and 27: (S) neither the answer nor the mark shows a folded form, and a lost right ends the mark`, async (t) => {
  const { find, save } = await deskFor(t, [readsOf("ticket", names)]);
  await save([
    [1, { subject: "M\u00dcLLER-L\u00dcDENSCHEIDT" }],
    [2, { subject: "Zebra" }],
  ]);
  const question = { sort: ["subject"], limit: 1 };
  const page = await find(asker, question);
  assert.deepEqual(Object.keys(page).sort(), ["more", "next", "records"]);
  const [, sealed = ""] = String(page.next).split(".");
  for (const shown of [JSON.stringify(page), Buffer.from(sealed, "base64url").toString("latin1")]) {
    assert.doesNotMatch(shown, /muller|ludenscheidt/);
  }
  const { next: after } = page;
  const asked = find([member("other")], { ...question, after }).catch((error) => error.code);
  assert.equal(await asked, "access.denied");
});

test(`${engine}: RFC 28 rule 21: both servers give 180 generated texts the order that memory gives`, async (t) => {
  const { save, list } = await deskFor(t);
  const letters = [..."aAbB\u00e4\u00c4\u00e9E\u00df\u00f8 -_%1Z\u017c\u0130\u03a3\u{1F600}\ufb01\uffee"];
  const texts = Array.from({ length: 180 }, (_, index) =>
    index % 17 === 0 ? null : [index, index * 7, index * 13].map((at) => letters[at % letters.length]).join(""),
  );
  await save(texts.map((subject, index) => [index + 1, { subject }]));
  // By the characters, as their numbers in Unicode have them, and an empty one first.
  const bytes = (subject: string | null) => (subject === null ? undefined : Buffer.from(fold(subject)));
  const expected = texts
    .map((subject, index) => ({ number: index + 1, own: bytes(subject) }))
    .sort((a, b) => {
      const byText = a.own && b.own ? Buffer.compare(a.own, b.own) : Number(Boolean(a.own)) - Number(Boolean(b.own));
      return byText || a.number - b.number;
    })
    .map(({ number }) => number);
  assert.deepEqual(await list(["subject"]), expected);
  assert.deepEqual(await list(["-subject"]), expected.toReversed());
});
