// One record with what it points to, for code: `get` and `findOne` with `include` (RFC 27 rules 15, 38 and 46 to 49).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, agent, birch, idOf, member, reads, readsOf, sendingBy } from "./support/desk.ts";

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
