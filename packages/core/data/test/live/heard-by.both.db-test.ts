// Of which changes a listener hears. The changes are made up here, but for the last test, which saves them.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { SavedChange } from "@unpublished/database";
import { heardBy, heardByEach } from "../../src/live/live.ts";
import { accessFor, acme, agent, birch, desk, idOf, member, model, reads, readsOf } from "../find/support/desk.ts";
import { engine } from "../support/database.ts";

const now = "2026-12-23T10:00:00.000Z";

interface Seen {
  readonly record: number;
  readonly kind?: SavedChange["kind"];
  readonly fields?: readonly string[];
  readonly workspace?: string;
  readonly collection?: string;
}
const changeOf = ({ record, kind = "update", fields = ["title"], workspace = acme, collection = "ticket" }: Seen) => ({
  ...{ workspaceId: workspace, record: idOf(record), collection: `app.col_${collection}`, kind, version: 1 },
  ...{ fields: fields.map((name) => `app.fld_${name}`), commit: idOf(900), savedAt: 0 },
});

async function listening(t: TestContext, roles: Parameters<typeof desk>[1], own = model) {
  const { database, tables, saveIn, find } = await desk(t, roles, { foreignKeys: false, model: own });
  const access = accessFor(roles, own);
  return {
    ...{ database, saveIn, find },
    /** The numbers of those that each can find now, or nothing if there are too many. */
    async finds(
      all: readonly (readonly Principal[])[],
      known: readonly number[] | "all",
      where?: object,
      company = acme,
    ) {
      const ids = known === "all" ? known : known.map(idOf);
      const answers = await database.read(company, (session) =>
        heardByEach(
          session,
          { model: own, tables, access, now },
          all.map((bearers) => ({ from: "ticket", bearers, changes: [], known: ids, ...(where && { where }) })),
        ),
      );
      return answers.map((one) =>
        "error" in one
          ? assert.fail(String(one.error))
          : one.found?.map((id) => Number(id.slice(-12))).toSorted((a, b) => a - b),
      );
    },
    /** The numbers of the records, and the version of each. */
    async hears(bearers: readonly Principal[], changes: readonly Seen[], where?: object, at = now, company = acme) {
      const heard = await database.read(company, (session) =>
        heardBy(
          session,
          { model: own, tables, access, from: "ticket", bearers, now: at, ...(where && { where }) },
          changes.map(changeOf),
        ),
      );
      return heard.map(({ id, version }) => [Number(id.slice(-12)), version]).toSorted(([a = 0], [b = 0]) => a - b);
    },
  };
}
const every = (count: number, more: Omit<Seen, "record"> = {}) =>
  Array.from({ length: count }, (_, index) => ({ record: index + 1, ...more }));

test(`${engine}: (S) nobody hears of a record that they may not find, whatever the reason`, async (t) => {
  const { saveIn, hears } = await listening(t, {
    red: [reads(["title"], "red")],
    all: [reads(["title"])],
    none: [readsOf("customer", ["name"])],
    behind: [
      readsOf("ticket", ["title"], ({ customer }) =>
        (customer as unknown as Record<"name", { eq(v: string): unknown }>).name.eq("Port"),
      ),
      readsOf("customer", ["name"]),
    ],
  });
  await saveIn(
    acme,
    [
      [70, { name: "Port" }],
      [71, { name: "Bridge" }],
    ],
    "customer",
  );
  await saveIn(acme, [
    [1, { title: "a", team: "red", customer_id: idOf(71) }],
    [2, { title: "b", team: "blue", customer_id: idOf(70) }],
  ]);
  await saveIn(birch, [[3, { title: "c", team: "red" }]]);
  const changes = [...every(3), { record: 3, workspace: birch }, { record: 70, collection: "customer" }];
  assert.deepEqual(await hears([member("red")], changes), [[1, 1]]);
  assert.deepEqual(await hears([member("behind")], changes), [[2, 1]]);
  // A program with a token, or an agent: each of them has to be allowed.
  assert.deepEqual(await hears([agent(["all"], ["red"])], changes), [[1, 1]]);
  assert.deepEqual(await hears([{ kind: "system", roles: ["red"] }], changes), [[1, 1]]);
  assert.deepEqual(await hears([member("all")], changes, undefined, now, birch), [[3, 1]]);
  // An app can give an ID itself, so another company can have a record with the same one.
  assert.deepEqual(await hears([member("red")], [{ record: 1, workspace: birch }]), []);
  // Both are refused as by `find`, also if nothing has changed.
  await assert.rejects(hears([member("none")], []), { code: "access.denied" });
  await assert.rejects(hears([member("red")], [], { team: "red" }), { code: "access.field_not_readable" });
  await assert.rejects(
    hears([member("behind")], [], { relation: "customer", some: { field: "note", op: "eq", value: "x" } }),
    {
      code: "access.field_not_readable",
    },
  );
});

test(`${engine}: (S) nobody hears that only something changed that they may not read`, async (t) => {
  const { saveIn, hears } = await listening(t, { half: [reads(["title"]), reads(["secret"], "red")] });
  await saveIn(acme, [
    [1, { title: "a", team: "red" }],
    [2, { title: "b", team: "blue" }],
  ]);
  const half = [member("half")];
  const both = (more: Omit<Seen, "record">) => hears(half, every(2, more));
  const all = [
    [1, 1],
    [2, 1],
  ];
  assert.deepEqual(await both({ fields: ["secret"] }), [[1, 1]]);
  assert.deepEqual(await both({ fields: ["team"] }), []);
  assert.deepEqual(await both({ fields: ["unknown"] }), []);
  assert.deepEqual(await both({ fields: ["team", "title"] }), all);
  assert.deepEqual(await hears(half, [...every(2, { fields: ["team"] }), ...every(2)]), all);
  // A new one is told whatever changed after it, and so is one that is back.
  for (const kind of ["create", "restore"] as const) {
    assert.deepEqual(await hears(half, [...every(2, { kind, fields: [] }), ...every(2, { fields: ["team"] })]), all);
  }
});

test(`${engine}: (S) of random changes, everybody hears exactly what find shows them`, async (t) => {
  const teams = ["red", "blue", "green"];
  const roles = {
    red: [reads(["title", "secret"], "red")],
    blue: [reads(["title"], "blue"), reads(["team"])],
    all: [reads(["title", "team", "secret"])],
    mixed: [reads(["secret"], "green"), reads(["title"], "red")],
  };
  const { saveIn, hears, find } = await listening(t, roles);
  // The same each time: a multiplication that goes through all numbers in an order that looks random.
  let last = 7;
  const next = (below: number) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
  const rows = every(200).map(({ record }) => [record, { title: `t${next(5)}`, team: teams[next(3)] }] as const);
  await saveIn(acme, rows);
  const names = ["title", "team", "secret"];
  const changes = every(200).map((one) => ({ ...one, fields: names.filter(() => next(2) === 0) }));
  const listeners = [
    ...Object.keys(roles).map((role) => [member(role)]),
    [member("red", "blue")],
    [agent(["all"], ["mixed"])],
  ];
  for (const bearers of listeners) {
    for (const where of [undefined, { title: "t1" }]) {
      const question = where && { field: "title", op: "eq", value: where.title };
      const isRefused = await find(bearers, { ...(question && { where: question }), limit: 1 }).then(
        () => false,
        () => true,
      );
      if (isRefused) {
        await assert.rejects(hears(bearers, changes, where));
        continue;
      }
      const { records } = await find(bearers, { ...(question && { where: question }), limit: 200 });
      const found = new Map(records.map((record) => [record.id, record]));
      const shown = changes.flatMap(({ record, fields }) => {
        const one = found.get(idOf(record));
        return one !== undefined && fields.some((name) => name in one) ? [[record, Number(one.version)]] : [];
      });
      assert.ok(shown.length > 0);
      assert.deepEqual(await hears(bearers, changes, where), shown);
    }
  }
});

test(`${engine}: S-090 of more changes than one question takes, each is heard once`, async (t) => {
  const { saveIn, hears } = await listening(t, { all: [reads(["title", "shift"])] });
  const changes = every(450);
  await saveIn(
    acme,
    changes.map(({ record }) => [record, { title: `ticket ${record}` }] as const),
  );
  assert.deepEqual(
    (await hears([member("all")], changes)).map(([record]) => record),
    changes.map(({ record }) => record),
  );
});

test(`${engine}: (S) S-108.6 of the records that a page has, only those are left that it can find now, up to 1,000`, async (t) => {
  const { saveIn, finds } = await listening(t, {
    red: [reads(["title", "team"], "red")],
    all: [reads(["title", "team"])],
  });
  await saveIn(acme, [
    [1, { title: "a", team: "red" }],
    [2, { title: "b", team: "blue" }],
  ]);
  await saveIn(birch, [[3, { title: "c", team: "red" }]]);
  const both = [[member("red")], [member("all")]];
  // 3 is of another company, and 4 was deleted.
  assert.deepEqual(await finds(both, [1, 2, 3, 4]), [[1], [1, 2]]);
  assert.deepEqual(await finds(both, [2, 4], { team: "red" }), [[], []]);
  assert.deepEqual(await finds(both, "all"), [[1], [1, 2]]);
  assert.deepEqual(await finds([[member("all")]], "all", undefined, birch), [[3]]);
  for (let from = 100; from < 1100; from += 200) {
    await saveIn(
      acme,
      Array.from({ length: 200 }, (_, count) => [from + count, { title: "d", team: "blue" }]),
    );
  }
  assert.deepEqual(
    (await finds(both, "all")).map((one) => one?.length),
    [1, undefined],
  );
  assert.deepEqual(
    (await finds([[member("all")]], "all", { team: "blue" })).map((one) => one?.length),
    [undefined],
  );
  assert.deepEqual(
    (await finds([[member("all")]], "all", { title: "d" })).map((one) => one?.length),
    [1000],
  );
});
