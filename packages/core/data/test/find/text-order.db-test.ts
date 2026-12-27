// A list by a text stands in the order that people expect: capital letters and accents do not count (RFC 28 rules 16, 21,
// 24, 26 and 27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, onceOf } from "../support/database.ts";
import { birch, idOf, member, readsOf } from "./support/desk.ts";
import { asker, deskFor, names } from "./support/texts.ts";

const once = onceOf(test);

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

once(`${engine}: RFC 28 rule 26: (S) the order tells nothing of a hidden name, or of another workspace`, async (t) => {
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

once(
  `${engine}: RFC 27 rule 13: (S) nobody sorts by a text that is hidden on some records, also not by that of a member`,
  async (t) => {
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
  },
);

once(
  `${engine}: RFC 28 rules 24 and 27: (S) neither the answer nor the mark shows a folded form, and a lost right ends the mark`,
  async (t) => {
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
  },
);
