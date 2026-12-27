// What the code of an action finds, with its own rights (RFC 27 rules 46 to 50).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { DataAccess, FoundRecord, ReadAccess } from "@unpublished/contracts";
import { stored } from "@unpublished/database";
// From the source: a mark is made with a key of the module, and the built package would be another one.
import { remove } from "../../src/delete/delete.ts";
import { giveOut } from "../../src/give-out/give-out.ts";
import { restore } from "../../src/restore/restore.ts";
import { historyOf } from "../../src/run/history-of.ts";
import { makeRecordStore } from "../../src/run/run.ts";
import { savesOf } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, ana, birch, idOf, member, numbersOf, reads, readsOf } from "./support/desk.ts";

const is = (field: string, value: unknown) => ({ field, op: "eq", value });
const certain = { certain: true };
const denied = { code: "access.denied" };
const fields = ["title", "team", "secret", "customer"];
const system = (...roles: string[]): Principal => ({ kind: "system", roles });

test(`${engine}: rule 50: a field in \`restricted\` throws when it is read by name, also in a record that came along`, async (t) => {
  const { saveIn, asCode } = await coding(t, {
    some: [reads(["title", "customer"]), reads(["secret"], "red"), readsOf("customer", ["name"])],
  });
  await saveIn(acme, [[10, { name: "Kim", note: "s3cret" }]], "customer");
  await saveIn(acme, [
    [1, { title: "a", team: "red", secret: "own", customer_id: idOf(10) }],
    [2, { title: "b", team: "blue", secret: "s3cret", customer_id: idOf(10) }],
  ]);
  await asCode([member("some")], async (data) => {
    const { records } = await data("ticket").find({
      ...{ select: ["title", "secret"], include: { customer: { select: ["name", "note"] } } },
    });
    const [open, closed] = records;
    assert.equal(open?.["secret"], "own");
    assert.deepEqual(closed?.restricted, ["secret"]);
    const refused = (field: string) => ({ code: "access.field_denied", fields: [field] });
    assert.throws(() => closed?.["secret"], refused("secret"));
    // Both have the same customer.
    for (const record of records) {
      const customer = record["customer"] as { readonly name: string; readonly note: string };
      assert.equal(customer.name, "Kim");
      assert.throws(() => customer.note, refused("note"));
    }
    assert.ok(!JSON.stringify(records).includes("s3cret"));
    // A list that came along, from the other side.
    const [kim] = (await data("customer").find({ include: { "ticket.customer": { select: ["secret"] } } })).records;
    const list = kim?.["ticket.customer"] as { readonly records: readonly Readonly<Record<string, unknown>>[] };
    assert.equal(list.records[0]?.["secret"], "own");
    assert.throws(() => list.records[1]?.["secret"], refused("secret"));
    const one = await data("ticket").findOne({ title: "b" });
    assert.throws(() => one?.["secret"], refused("secret"));
  });
});

test(`${engine}: (S) S-050.1: a hidden record and none at all give the same refusal`, async (t) => {
  const { saveIn, asCode } = await coding(t, {
    red: [reads(fields, "red"), readsOf("customer", ["name"])],
    all: [reads(fields), readsOf("customer", ["name"])],
  });
  const ask = async () => {
    for (const bearers of [[member("red")], [system("all"), member("red")]]) {
      await assert.rejects(
        asCode(bearers, (data) => data("ticket").exists({ title: "hidden" })),
        denied,
      );
      await assert.rejects(
        asCode(bearers, (data) => data("ticket").find({ where: is("title", "hidden") }, certain)),
        denied,
      );
    }
  };
  await ask();
  await saveIn(acme, [[1, { title: "hidden", team: "blue" }]]);
  await ask();
  // Without `certain`, it is as good as none.
  assert.equal(await asCode([member("red")], (data) => data("ticket").findOne({ title: "hidden" })), undefined);
  const found = await asCode([system("all")], (data) => data("ticket").findOne({ title: "hidden" }, certain));
  assert.equal(found?.id, idOf(1));
});

test(`${engine}: (S) rule 46: the code of a plugin finds with the role of the plugin, also before the transaction`, async (t) => {
  const { saveIn, asCode, read } = await coding(t, { ana: [reads(fields)], plugin: [reads(["title"], "red")] });
  await saveIn(acme, [
    [1, { title: "a", team: "red" }],
    [2, { title: "a", team: "blue" }],
  ]);
  const [person, plugin] = [[member("ana")], [system("plugin")]];
  const numbers = async (data: DataAccess | typeof before) => numbersOf((await data("ticket").find({})).records);
  const before = read(acme, plugin, undefined);
  assert.deepEqual(await asCode(person, numbers), [1, 2]);
  assert.deepEqual(await asCode(plugin, numbers), [1]);
  assert.deepEqual(await numbers(before), [1]);
  assert.deepEqual(await numbers(read(birch, plugin, undefined)), []);
  assert.equal((await before("ticket").findOne({ title: "a" }))?.id, idOf(1));
  await assert.rejects(before("ticket").exists({ title: "a" }), denied);
  // Those of another company, and those that are hidden from the plugin, do not count.
  await saveIn(birch, [[3, { title: "a", team: "red" }]]);
  const counts = [read(acme, person, undefined), before, read(birch, person, undefined)].map((data) =>
    data("ticket").count({ title: "a" }),
  );
  assert.deepEqual(await Promise.all(counts), [2, 1, 1]);
  assert.equal(await read(acme, person, undefined)("ticket").exists({ team: "blue" }), true);
});

test(`${engine}: \`each\` gives every record once in questions of 200, and \`find\` goes on after its mark`, async (t) => {
  const { database, saveIn, options } = await coding(t, { all: [reads(fields)], red: [reads(["title"], "red")] });
  const rows = Array.from({ length: 401 }, (_, index) => [
    index + 1,
    { title: "same", team: index % 200 === 7 ? "red" : "blue" },
  ]) as Parameters<typeof saveIn>[1];
  await saveIn(acme, rows);
  let questions = 0;
  const counting: typeof database = {
    ...database,
    read: (...given) => {
      questions += 1;
      return database.read(...given);
    },
  };
  const { read } = makeRecordStore(counting, options);
  const kim = { kind: "member", member: ana } as const;
  const tom = { kind: "member", member: idOf(77) } as const;
  const tickets = read(acme, [member("all")], kim)("ticket");
  const numbersFrom = async (records: AsyncIterable<FoundRecord>) => numbersOf(await Array.fromAsync(records));
  const whole = rows.map(([number]) => number);

  assert.deepEqual(await numbersFrom(tickets.each({ sort: ["createdAt"] })), whole);
  assert.equal(questions, 3);
  for await (const { id } of tickets.each({})) {
    assert.equal(id, idOf(1));
    break;
  }
  assert.equal(questions, 4);
  assert.deepEqual(await numbersFrom(read(acme, [member("red")], kim)("ticket").each({})), [8, 208]);

  // A short condition holds for every page.
  const blue = whole.filter((number) => (number - 1) % 200 !== 7);
  assert.deepEqual(await numbersFrom(tickets.each({ where: { title: "same", team: "blue" } })), blue);

  // With `certain`, whoever may not see all of them hears it before the first one.
  const part = read(acme, [member("red")], kim)("ticket").each({}, certain);
  await assert.rejects(numbersFrom(part), denied);

  // Page by page, while others add records before and behind the mark.
  const [seen, question] = [[] as number[], { select: ["title"], sort: ["createdAt"], limit: 150 }];
  for (let after: string | undefined, page = 1; page === 1 || after !== undefined; page += 1) {
    const found = await tickets.find({ ...question, ...(after !== undefined && { after }) });
    assert.equal(found.next !== undefined, found.more);
    seen.push(...numbersOf(found.records));
    after = found.next;
    // The first one is older than all that are there, so it stands before the mark. The others stand behind it.
    const older = page === 1 && { created_at: stored("datetime", "2026-12-22T10:00:00Z") };
    await saveIn(acme, [[1000 + page, { title: "new", team: "blue", ...older }]]);
  }
  assert.deepEqual(seen, [...whole, 1002]);

  const { next: after = "" } = await tickets.find(question);
  const refused = { code: "data.page_mark_invalid" };
  const others = [
    read(acme, [member("all")], tom),
    read(birch, [member("all")], kim),
    read(acme, [system("all")], kim),
    read(acme, [member("all")], undefined),
  ];
  for (const [index, other] of others.entries()) {
    await assert.rejects(other("ticket").find({ ...question, after }), refused, String(index));
  }
  // In a transaction too, and there it is the same mark.
  const inAction = <T>(work: (data: DataAccess) => Promise<T>) =>
    database.transaction(acme, (session) => {
      const head = {
        ...{ id: idOf(900), now: "2026-12-23T10:00:00.000Z", newId: () => idOf(901), action: "ticket.look" },
        ...({ cause: "request", caller: "member:1" } as const),
      };
      return work(
        savesOf(options, { remove, restore, giveOut, historyOf })(session, head).part(
          { name: "ticket.look", by: kim },
          [member("all")],
        ).data,
      );
    });
  assert.equal((await inAction((data) => data("ticket").find({ ...question, after }))).records.length, 150);
  assert.equal((await inAction((data) => numbersFrom(data("ticket").each({})))).length, 404);
});

test("each question takes `strong` and gives the same, in a route and in an action, and refuses a text in its place", async (t) => {
  const { database, saveIn, options, asCode } = await coding(t, { all: [reads(fields)] });
  await saveIn(acme, [
    [1, { title: "a", team: "red" }],
    [2, { title: "b", team: "red" }],
  ]);
  const kim = { kind: "member", member: ana } as const;
  const red = { team: "red" };
  const answersOf = async (data: DataAccess | ReadAccess, more: { readonly strong?: boolean }) => {
    const tickets = data("ticket");
    return [
      numbersOf((await tickets.find({ where: red, ...more })).records),
      numbersOf(await Array.fromAsync(tickets.each({ where: red, ...more }))),
      (await tickets.findOne(red, more))?.id,
      (await tickets.get(idOf(1), more))["title"],
      (await tickets.get(idOf(1), { include: {}, ...more }))["title"],
      await tickets.count(red, more),
      (await tickets.history(idOf(1), more)).entries,
    ];
  };
  const inRoute = makeRecordStore(database, options).read(acme, [member("all")], kim);
  for (const strong of [true, false]) {
    assert.deepEqual(await answersOf(inRoute, { strong }), [[1, 2], [1, 2], idOf(1), "a", "a", 2, []]);
    const [without, withIt] = await asCode([member("all")], async (data) => [
      await answersOf(data, {}),
      await answersOf(data, { strong }),
    ]);
    assert.deepEqual(withIt, without);
  }
  const wrong = { strong: "yes" as unknown as boolean };
  const tickets = inRoute("ticket");
  await assert.rejects(tickets.find({ where: red, ...wrong }), { code: "input.invalid", fields: ["strong"] });
  for (const ask of [
    () => tickets.findOne(red, wrong),
    () => tickets.get(idOf(1), wrong),
    () => tickets.count(red, wrong),
    () => tickets.sum("title", red, wrong),
    () => tickets.history(idOf(1), wrong),
  ]) {
    await assert.rejects(ask, { name: "TypeError", message: /strong/u });
  }
});
