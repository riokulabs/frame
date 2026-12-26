// One record with what it points to, for code: `get` and `findOne` with `include` (RFC 27 rules 15, 38 and 46 to 49).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, agent, birch, desk, idOf, member, model, reads, readsOf, sendingBy } from "./support/desk.ts";

type Include = NonNullable<NonNullable<Parameters<ReturnType<DataAccess>["findOne"]>[1]>["include"]>;
const customers = ["name", "note", "parent", "keeper"];
const tickets = ["title", "team", "secret", "customer"];
const roles = {
  all: [reads(tickets), readsOf("customer", customers)],
  blue: [reads(tickets), readsOf("customer", customers, (record) => record.name?.eq("Blue"))],
  // The link itself only in red tickets, and never the note of a customer.
  some: [reads(["title", "team"]), reads(["customer"], "red"), readsOf("customer", ["name"])],
  outsider: [readsOf("customer", customers)],
};
const [red, blue, gone, foreign] = [11, 12, 19, 21];

/**
 * Five tickets: of a red customer, whose parent is the blue one, of the blue one, of one that is gone, of one in another
 * workspace, and of none. Without foreign keys, the table takes them all.
 */
async function served(t: TestContext) {
  const at = await coding(t, roles);
  const rows = (pairs: readonly (readonly [number, number | null])[]) =>
    pairs.map(
      ([number, customer]) =>
        [number, { title: `t${number}`, team: "blue", customer_id: customer && idOf(customer) }] as const,
    );
  await at.saveIn(birch, [[foreign, { name: "Blue", note: "theirs" }]], "customer");
  await at.saveIn(birch, rows([[9, red]]));
  await at.saveIn(acme, [[red, { name: "Red", note: "late", parent_id: idOf(blue) }]], "customer");
  await at.saveIn(acme, [[blue, { name: "Blue", note: "kind" }]], "customer");
  await at.saveIn(
    acme,
    rows([
      [1, red],
      [2, blue],
      [3, gone],
      [4, foreign],
      [5, null],
    ]),
  );
  return at;
}
/** As a list says it in public: `get` does not name what is hidden, and throws for it. */
const plain = (record: FoundRecord | undefined): unknown => {
  const { restricted: _, ...shown } = record ?? assert.fail("It is not there.");
  return JSON.parse(JSON.stringify(shown));
};
/** Counts the statements that ask for rows. */
function counted() {
  const seen = { asked: 0 };
  const through = (session: Session) =>
    sendingBy(session, ((...given) => {
      seen.asked += 1;
      return session.rows(...given);
    }) as Session["rows"]);
  return { seen, through };
}

test(`${engine}: a record comes with what it points to, over several relations, with all fields or those of \`select\``, async (t) => {
  const { asCode } = await served(t);
  await asCode([member("all")], async (data) => {
    const named = {
      select: ["title"],
      include: { customer: { select: ["name"], include: { parent: true } } },
    } as const;
    const { get, findOne } = data("ticket");
    const one = await get(idOf(1), named);
    const { createdAt, createdBy, updatedAt, updatedBy, ...parent } = (
      one["customer"] as { readonly parent: Record<string, unknown> }
    ).parent;
    assert.ok(createdAt && updatedAt && createdBy !== undefined && updatedBy !== undefined);
    assert.deepEqual(parent, { id: idOf(blue), version: 1, name: "Blue", note: "kind", parent: null, keeper: null });
    assert.deepEqual(
      JSON.parse(JSON.stringify(await get(idOf(1), { ...named, include: { customer: { select: ["name"] } } }))),
      {
        ...{ id: idOf(1), version: 1, title: "t1" },
        customer: { id: idOf(red), version: 1, name: "Red" },
      },
    );
    const all = await get(idOf(2), { include: { customer: true } });
    assert.deepEqual(plain(all as FoundRecord), plain(await findOne({ title: "t2" }, { include: { customer: {} } })));
    assert.equal((await get(idOf(5), { include: { customer: true } }))["customer"], null);
  });
});

test(`${engine}: (S) what is hidden, gone or of another workspace looks as in a list, for each who asks`, async (t) => {
  const { database, asCode, read } = await served(t);
  // The links are really there.
  const saved = await database.transaction(acme, ({ build, rows }) =>
    rows(build.selectFrom("ticket").select(["id", "customer_id"]).where("workspace_id", "=", acme).orderBy("id"), {
      id: "id",
      customer_id: "id",
    }),
  );
  assert.deepEqual(
    saved.map((row) => row["customer_id"]),
    [red, blue, gone, foreign].map(idOf).concat([null as never]),
  );
  const askers: Principal[][] = [
    [member("all")],
    [member("blue")],
    [member("some")],
    [agent(["all"], ["blue"])],
    [member("all"), { kind: "system", roles: ["blue"] }],
  ];
  const ways: [string, number, Include][] = [
    ...[1, 2, 3, 4, 5].map((id): [string, number, Include] => [
      "ticket",
      id,
      { customer: { include: { parent: {} } } },
    ]),
    ...[red, blue].map((id): [string, number, Include] => ["customer", id, { "ticket.customer": {}, parent: {} }]),
  ];
  for (const bearers of askers) {
    const inRoute = read(acme, bearers, undefined);
    const both = async (data: DataAccess) => {
      for (const [name, number, include] of ways) {
        const id = idOf(number);
        const about = JSON.stringify([bearers, name, number]);
        if (name === "customer" && bearers.some((one) => one.kind === "member" && one.roles.includes("some"))) {
          // Not on every ticket may they read whose it is, so the list from the other side is refused, as in a list.
          await assert.rejects(data(name).get(id, { include }), { code: "access.field_not_readable" }, about);
          await assert.rejects(data(name).find({ include }), { code: "access.field_not_readable" }, about);
          continue;
        }
        const [listed] = (await data(name).find({ where: { field: "id", op: "eq", value: id }, include })).records;
        if (listed === undefined) {
          await assert.rejects(data(name).get(id, { include }), { code: "data.not_found" }, about);
          assert.equal(await data(name).findOne({ id }, { include }), undefined, about);
          continue;
        }
        assert.deepEqual(plain((await data(name).get(id, { include })) as FoundRecord), plain(listed), about);
        assert.deepEqual(plain(await data(name).findOne({ id }, { include })), plain(listed), about);
        assert.ok(!JSON.stringify(listed).includes("theirs") && !JSON.stringify(listed).includes(idOf(9)), about);
      }
    };
    await asCode(bearers, both);
    await both(inRoute as DataAccess);
  }
  const customerOf = async (number: number, ...names: string[]) =>
    asCode(
      [member(...names)],
      async (data) => (await data("ticket").get(idOf(number), { include: { customer: true } }))["customer"],
    );
  for (const [number, role] of [
    [1, "blue"],
    [3, "all"],
    [4, "all"],
  ] as const) {
    assert.deepEqual(await customerOf(number, role), { unavailable: true }, `${number} ${role}`);
  }
});

test(`${engine}: (S) a relation that the code may not read throws by its name, and its target is not read`, async (t) => {
  const { saveIn, asCode } = await served(t);
  const { seen, through } = counted();
  const refused = (field: string) => ({ code: "access.field_denied", fields: [field] });
  await asCode(
    [member("some")],
    async (data) => {
      const include = { customer: true } as const;
      const record = await data("ticket").get(idOf(1), { include });
      assert.equal(seen.asked, 1, "nobody asked for the customer");
      assert.equal(record["title"], "t1");
      assert.throws(() => record["customer"], refused("customer"));
      // With `select`, it is as if it were named there.
      await assert.rejects(data("ticket").get(idOf(1), { select: ["title"], include }), refused("customer"));
      const kim = (await data("customer").get(idOf(red), { select: ["name"] }))["name"];
      assert.equal(kim, "Red");
    },
    through,
  );
  // The link is open here, and the note of the customer is not.
  await saveIn(acme, [[6, { title: "t6", team: "red", customer_id: idOf(red) }]]);
  await asCode([member("some")], async (data) => {
    const { customer } = await data("ticket").get(idOf(6), { include: { customer: true } });
    const kim = customer as { readonly name: string; readonly note: string };
    assert.equal(kim.name, "Red");
    assert.throws(() => kim.note, refused("note"));
  });
});

test(`${engine}: the statements do not grow with the records behind a relation`, async (t) => {
  const { saveIn, asCode } = await served(t);
  const statementsFor = async (number: number, include?: Include) => {
    const { seen, through } = counted();
    await asCode(
      [member("all")],
      (data) => data("customer").get(idOf(number), include === undefined ? {} : { include }),
      through,
    );
    return seen.asked;
  };
  const include = { "ticket.customer": { include: { customer: { include: { parent: true } } } } } as const;
  assert.equal(await statementsFor(blue), 1);
  assert.equal(await statementsFor(blue, { "ticket.customer": true }), 2);
  assert.equal(await statementsFor(red, include), 4);
  const more = Array.from({ length: 30 }, (_, index) => [100 + index, { customer_id: idOf(red) }] as const);
  await saveIn(acme, more);
  assert.equal(await statementsFor(red, include), 4);
});

test(`${engine}: two relations that lead to the same record each show what was asked of them`, async (t) => {
  const [ticket, customer] = model.collections;
  const own = ticket?.fields.find(({ name }) => name === "customer");
  assert.ok(ticket && customer && own);
  const payer = { ...own, id: "fld_payer", name: "payer" };
  const twice: Model = { ...model, collections: [{ ...ticket, fields: [...ticket.fields, payer] }, customer] };
  const { saveIn, asCode } = await coding(
    t,
    { all: [reads([...tickets, "payer"]), readsOf("customer", customers)] },
    twice,
  );
  await saveIn(acme, [[red, { name: "Red", note: "late" }]], "customer");
  await saveIn(acme, [[1, { customer_id: idOf(red), payer_id: idOf(red) }]]);
  const include = { customer: { select: ["name"] }, payer: { select: ["note"] } };
  const found = await asCode([member("all")], (data) => data("ticket").get(idOf(1), { select: [], include }));
  const both = { id: idOf(red), version: 1 };
  assert.deepEqual(found, {
    id: idOf(1),
    version: 1,
    customer: { ...both, name: "Red" },
    payer: { ...both, note: "late" },
  });
});

test(`${engine}: the short condition also counts for the records behind a relation`, async (t) => {
  const { asCode } = await served(t);
  await asCode([member("all")], async (data) => {
    const include = { "ticket.customer": { where: { title: "t2" }, select: ["title"] } };
    const listOf = async (number: number) => {
      const { records } = (await data("customer").get(idOf(number), { include }))["ticket.customer"] as {
        readonly records: readonly FoundRecord[];
      };
      return records.map(({ title }) => title);
    };
    assert.deepEqual([await listOf(blue), await listOf(red)], [["t2"], []]);
    const page = await data("customer").find({ where: { name: "Blue" }, include });
    const [blueOne = assert.fail()] = page.records;
    assert.equal((blueOne["ticket.customer"] as { readonly records: readonly unknown[] }).records.length, 1);
  });
});

test(`${engine}: (S) what cannot be asked is refused before anything is read, and first of all whoever may read nothing`, async (t) => {
  const { asCode } = await served(t);
  const { seen, through } = counted();
  await asCode(
    [member("all")],
    async (data) => {
      const { get, findOne } = data("ticket");
      const both = async (include: unknown, expected: object) => {
        await assert.rejects(get(idOf(1), { include } as never), expected);
        await assert.rejects(findOne({ title: "t1" }, { include } as never), expected);
      };
      const deep = { customer: { include: { parent: { include: { parent: { include: { parent: true } } } } } } };
      const many = { limit: 200, include: { customer: { include: { "ticket.customer": { limit: 200 } } } } };
      await both({ nothing: true }, { code: "input.invalid", fields: ["include.nothing"] });
      await both({ title: true }, { code: "input.invalid", fields: ["include.title"] });
      await both({ customer: false }, { code: "input.invalid", fields: ["include.customer"] });
      await both(deep, { code: "data.query_too_large" });
      await both({ customer: { include: { "ticket.customer": many } } }, { code: "data.query_too_large" });
      await both({ customer: undefined }, { name: "TypeError", message: /include\.customer is undefined/ });
      await both(undefined, { name: "TypeError", message: /include is undefined/ });
      await assert.rejects(data("ticket").count({ title: "a" }, { include: {} } as never), TypeError);
    },
    through,
  );
  assert.equal(seen.asked, 0);
  await asCode([member("outsider")], async (data) => {
    const wrong = { include: { nothing: true } } as const;
    await assert.rejects(data("ticket").get(idOf(1), wrong), { code: "data.not_found" });
    await assert.rejects(data("ticket").findOne({ title: "t1" }, wrong), { code: "access.denied" });
  });
  // Whoever has to be certain has to see everything of what comes along too.
  const certain = { certain: true, include: { customer: true } } as const;
  await asCode([member("blue")], async (data) => {
    await assert.rejects(data("ticket").findOne({ title: "t1" }, certain), { code: "access.denied" });
  });
  await asCode([member("all")], async (data) => assert.ok(await data("ticket").findOne({ title: "t1" }, certain)));
});

test(`${engine}: from outside, \`true\` is no question for a relation`, async (t) => {
  const { find } = await desk(t, roles);
  await assert.rejects(find([member("all")], { include: { customer: true } }), {
    ...{ code: "input.invalid", fields: ["include.customer"] },
    message: "include.customer: Expected: an object. An empty one brings all fields.",
  });
});
