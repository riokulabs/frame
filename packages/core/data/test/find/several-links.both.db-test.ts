// Reading a field that points to several records, and what is hidden behind it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, type FoundRecord, includes, none, not, type Page, some } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { DataError } from "../../src/error.ts";
import { amongThese } from "../../src/find/find.ts";
import { acme, now } from "../save/support/desk.ts";
import { by, idOf, type Role, service, serviceDesk } from "../save/support/several-links.ts";
import { engine } from "../support/database.ts";

const ids = (...numbers: number[]) => numbers.map(idOf);
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);
const numberOf = (id: unknown) => Number(String(id).slice(-12));
const pageIn = (record: object | undefined, name: string) =>
  (record as Record<string, unknown> | undefined)?.[name] as Pick<Page, "records" | "more">;
const brought = (record: object | undefined, name = "devices") => {
  const value = pageIn(record, name);
  return { found: value.records.map(({ id }) => numberOf(id)), more: value.more };
};
const heard = async (work: Promise<unknown>) => {
  const error = await work.then(
    (value) => assert.fail(`It was answered: ${JSON.stringify(value)}`),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof DataError, String(error));
  return { code: error.code, message: error.message, fields: error.fields };
};
/** Counts what is sent from here on, also in the part of the session that has less time. */
function counting(session: Session) {
  const sent = { count: 0 };
  const watch = (one: Session) => {
    const { rows, within } = one;
    Object.assign(one, {
      rows: (...given: Parameters<Session["rows"]>) => {
        sent.count += 1;
        return rows.apply(one, given);
      },
      within: (...given: Parameters<Session["within"]>) => {
        const inner = within.apply(one, given);
        return inner === one ? one : watch(inner);
      },
    });
    return one;
  };
  watch(session);
  return sent;
}
const where = { name: "mail" };
const withDevices = { devices: true } as const;

test(`${engine}: (S) one hidden link and a hundred give the same answer everywhere, and none differs by the mark alone`, async (t) => {
  const everything = async (hidden: readonly number[], visible: readonly number[] = [2, 1]) => {
    const { make, link, reading, ask, addDevices, inAction } = await serviceDesk(t);
    await addDevices(acme, range(2001, 100), () => "blue");
    await make({ name: "mail", devices: ids(...visible) });
    if (hidden.length > 0) {
      await link(hidden);
    }
    await inAction({ action: "service.create" }, (data) =>
      data("service").create({ id: idOf(501), name: "house", parts: [service] }),
    );
    const answers = await reading(async (data, session) => {
      const sent = counting(session);
      const own = data("service");
      const all: unknown[] = [];
      const counts: number[] = [];
      const add = async (work: Promise<unknown>) => {
        all.push(await work);
        counts.push(sent.count);
      };
      await add(own.get(service));
      await add(own.get(service, { select: ["devices"] }));
      await add(own.get(service, { include: withDevices }));
      await add(own.findOne(where));
      await add(own.findOne(where, { include: withDevices }));
      await add(own.find({ where, include: withDevices }));
      await add(own.find({ where: { name: "house" }, include: { parts: { limit: 5, include: withDevices } } }));
      for await (const one of own.each({ where, include: withDevices })) {
        await add(Promise.resolve(one));
      }
      return { all, counts };
    }, "of-red");
    const outside = { from: "service", where: { field: "name", op: "eq", value: "mail" }, include: { devices: {} } };
    return { ...answers, all: [...answers.all, await ask(outside, "of-red")] };
  };
  const [none, one, hundred] = [await everything([]), await everything([11]), await everything(range(2001, 100))];
  assert.deepEqual(one, hundred);
  assert.deepEqual(one.counts, none.counts);
  const text = JSON.stringify(one.all);
  assert.equal(text.split('"moreHidden":["devices"]').length - 1, 9);
  assert.equal(
    text.replaceAll('"moreHidden":["devices"]', "").replaceAll(/,(?=\}|,)|(?<=\{),/g, ""),
    JSON.stringify(none.all),
  );
  const [got] = one.all as FoundRecord[];
  assert.deepEqual([got?.["devices"], got?.moreHidden, got?.["parts"]], [ids(1, 2), ["devices"], []]);
  // Nothing that they may see.
  const [alone, , listed] = (await everything([11, 12], [])).all as FoundRecord[];
  assert.deepEqual([alone?.["devices"], alone?.moreHidden], [[], ["devices"]]);
  assert.deepEqual([brought(listed), listed?.moreHidden], [{ found: [], more: false }, ["devices"]]);
});

test(`${engine}: (S) where somebody may not read the field, nothing is looked up for it, and only \`restricted\` names it`, async (t) => {
  const { make, inAction, reading } = await serviceDesk(t);
  await make({ name: "shut", devices: ids(1, 11) });
  await inAction({ action: "service.create" }, (data) =>
    data("service").create({ id: idOf(501), name: "open", devices: ids(1, 11) }),
  );
  const both = ["blind-when-shut", "of-red"] as const;
  const found = await reading(
    async (data, session) => {
      const { records } = await data("service").find({ include: { ...withDevices, parts: true } });
      const sent = counting(session);
      await data("service").find({ where: { name: "shut" }, include: { devices: true } });
      const refused = sent.count;
      await data("service").find({ where: { name: "open" }, include: { devices: true } });
      assert.deepEqual([refused, sent.count - refused], [1, 3]);
      return records;
    },
    ...both,
  );
  const [shut, open] = found;
  assert.deepEqual(
    [shut?.restricted, shut?.moreHidden],
    [["devices", "parts", "status"].filter((one) => shut?.restricted?.includes(one)), undefined],
  );
  assert.ok(shut?.restricted?.includes("devices"));
  assert.throws(() => shut?.["devices"], { code: "access.field_denied" });
  assert.deepEqual([open?.restricted?.includes("devices") ?? false, open?.moreHidden], [false, ["devices"]]);
  assert.deepEqual(brought(open), { found: [1], more: false });
  // Also of one record: whoever may not read the field does not hear that some of its links are hidden from them.
  for (const roles of [["blind", "of-red"], both] as const) {
    const answers = await reading(
      async (data) => [await data("service").get(service), await data("service").findOne({ name: "shut" })],
      ...roles,
    );
    for (const one of answers as readonly (Readonly<Record<string, unknown>> | undefined)[]) {
      assert.equal(one?.["moreHidden"], undefined);
      assert.throws(() => one?.["devices"], { code: "access.field_denied" });
    }
  }
});

test(`${engine}: (S) a link to a record that is gone is a mark, and never an ID`, async (t) => {
  const { make, link, reading } = await serviceDesk(t, false);
  await make({ devices: ids(1) });
  await link([77]);
  const one = await reading((data) => data("service").get(service), "editor");
  assert.deepEqual([one["devices"], one["moreHidden"]], [ids(1), ["devices"]]);
});

test(`${engine}: (S) whoever may not read the field on every service gets no list from the other side, as for one link`, async (t) => {
  const { make, ask, reading, inAction } = await serviceDesk(t);
  const back = { from: "device", include: { "service.devices": {} } };
  const refusals = async () => [await heard(ask(back, "blind")), await heard(ask(back, "blind-when-shut"))];
  // From the rights alone: no link, one at a service whose links they may read, and one at another that hides them too.
  const none = await refusals();
  assert.deepEqual(
    none.map(({ code, fields }) => [code, ...fields]),
    Array(2).fill(["access.field_not_readable", "service.devices"]),
  );
  await inAction({ action: "service.create" }, (data) =>
    data("service").create({ id: idOf(501), name: "open", devices: ids(1) }),
  );
  assert.deepEqual(await refusals(), none);
  await make({ name: "mail", devices: ids(1) });
  assert.deepEqual(await refusals(), none);
  const certain = { certain: true } as const;
  const sure = (role: Role) => reading((data) => data("service").find({ include: { devices: true } }, certain), role);
  assert.equal((await heard(sure("of-red"))).code, "access.denied");
  assert.equal((await sure("editor")).records.length, 2);
});

test(`${engine}: (S) such a field in a condition, an order or a sum is refused word for word, with or without the right to it`, async (t) => {
  const { make, change, ask, reading } = await serviceDesk(t);
  await make({ name: "mail" });
  const refusals = async (role: Role) => [
    await heard(ask({ from: "service", where: { field: "devices", op: "eq", value: idOf(1) } }, role)),
    await heard(
      ask({ from: "service", where: { relation: "devices", has: { field: "team", op: "eq", value: "red" } } }, role),
    ),
    await heard(ask({ from: "device", where: { relation: "service.devices", has: { and: [] } } }, role)),
    await heard(ask({ from: "service", sort: ["devices"] }, role)),
    await heard(ask({ from: "service", sort: ["devices.team"] }, role)),
    await reading((data) => data("service").sum("devices"), role).catch((error: Error) => error.message),
  ];
  const without = await refusals("editor");
  await change({ devices: { add: ids(1, 11) } });
  assert.deepEqual(await refusals("editor"), without);
  assert.deepEqual(await refusals("blind"), without);
  assert.deepEqual(
    new Set(without.slice(0, 5).map((one) => typeof one === "object" && "code" in one && one.code)),
    new Set(["input.invalid"]),
  );
});

test(`${engine}: (S) whether somebody may hear of a change asks for the right to the field, and never for its links`, async (t) => {
  const { make, place, database } = await serviceDesk(t);
  await make({ name: "mail", devices: ids(1, 11) });
  const seenBy = (role: Role) =>
    database.read(acme, async (session) => {
      const sent = counting(session);
      const find = amongThese({ ...place, from: "service", bearers: by(role), now }, { select: ["devices"] });
      return { found: await find(session, [service]), sent: sent.count };
    });
  const one = { id: service, version: 1 };
  assert.deepEqual(await seenBy("of-red"), { found: [one], sent: 1 });
  assert.deepEqual(await seenBy("blind"), { found: [{ ...one, restricted: ["devices"] }], sent: 1 });
});

test(`${engine}: (S) in a question, a hidden device counts for nothing, and whoever may not read the field hears the same for every device`, async (t) => {
  const { make, ask, reading, inAction } = await serviceDesk(t);
  await make({ name: "both", devices: ids(1, 11) });
  await inAction({ action: "service.create" }, async (data) => {
    await data("service").create({ name: "blue", devices: ids(11) });
    await data("service").create({ name: "empty" });
  });
  const team = (value: string) => ({ field: "team", op: "eq", value });
  const cases: [long: object, short: Record<string, unknown> | undefined, ofRed: string[], all: string[]][] = [
    [{ relation: "devices", some: team("blue") }, { devices: some({ team: "blue" }) }, [], ["blue", "both"]],
    [
      { relation: "devices", none: team("blue") },
      { devices: none({ team: "blue" }) },
      ["blue", "both", "empty"],
      ["empty"],
    ],
    [{ relation: "devices", every: team("red") }, undefined, ["blue", "both", "empty"], ["empty"]],
    [
      { relation: "devices", some: { field: "id", op: "eq", value: idOf(11) } },
      { devices: includes(idOf(11)) },
      [],
      ["blue", "both"],
    ],
    [
      { not: { relation: "devices", some: { field: "id", op: "eq", value: idOf(11) } } },
      { devices: not(includes(idOf(11))) },
      ["blue", "both", "empty"],
      ["empty"],
    ],
    [{ field: "devices", op: "isEmpty" }, { devices: empty() }, ["blue", "empty"], ["empty"]],
    [{ relation: "devices", some: { and: [] } }, { devices: some() }, ["both"], ["blue", "both"]],
  ];
  for (const [long, short, ofRed, all] of cases) {
    for (const [role, names] of [
      ["of-red", ofRed],
      ["editor", all],
    ] as const) {
      const what = `${role} ${JSON.stringify(long)}`;
      const page = await ask({ from: "service", where: long, count: "exact" }, role);
      assert.deepEqual(page.records.map(({ name }) => name).sort(), names, what);
      assert.deepEqual(page.count, { count: names.length, more: false }, what);
      if (short !== undefined) {
        assert.equal(await reading((data) => data("service").count(short), role), names.length, what);
      }
    }
  }
  const back = { relation: "service.devices", some: { field: "name", op: "eq", value: "both" } };
  assert.deepEqual(
    (await ask({ from: "device", where: back }, "of-red")).records.map(({ id }) => id),
    ids(1),
  );

  const refused = async (number: number) => {
    const some_ = { relation: "devices", some: { field: "id", op: "eq", value: idOf(number) } };
    return Promise.all([
      heard(ask({ from: "service", where: some_ }, "blind")),
      heard(ask({ from: "service", where: { field: "devices", op: "isEmpty" } }, "blind")),
      heard(ask({ from: "device", where: { and: [back, { field: "id", op: "eq", value: idOf(number) }] } }, "blind")),
    ]);
  };
  const first = await refused(1);
  assert.deepEqual(new Set(first.map(({ code }) => code)), new Set(["access.field_not_readable"]));
  assert.deepEqual([await refused(11), await refused(77)], [first, first]);
});
