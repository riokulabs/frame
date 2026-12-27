// Reading a field that points to several records, and what is hidden behind it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FoundRecord, Page } from "@unpublished/contracts";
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

test(`${engine}: (S) more behind the limit and the mark are two things, and a condition changes nothing in the mark`, async (t) => {
  const { make, change, ask, addDevices, link, inAction } = await serviceDesk(t);
  await addDevices(acme, range(21, 3), () => "red");
  await make({ name: "mail", devices: ids(1, 2, 3, 21, 22, 11) });
  const read = async (devices: object, ...roles: Role[]) => {
    const [one] = (await ask({ from: "service", sort: ["name"], include: { devices } }, ...roles)).records;
    return { ...brought(one), mark: one?.moreHidden };
  };
  assert.deepEqual(await read({ limit: 5 }, "of-red"), { found: [1, 2, 3, 21, 22], more: false, mark: ["devices"] });
  assert.deepEqual(await read({ limit: 5 }, "editor"), { found: [1, 2, 3, 11, 21], more: true, mark: undefined });
  const blue = { where: { field: "team", op: "eq", value: "blue" } };
  assert.deepEqual(await read(blue, "of-red"), { found: [], more: false, mark: ["devices"] });
  assert.deepEqual(await read(blue, "editor"), { found: [11], more: false, mark: undefined });
  // On one page, the mark stands only at the service that it is about.
  await inAction({ action: "service.create" }, (data) =>
    data("service").create({ id: idOf(501), name: "web", devices: ids(1) }),
  );
  const page = (await ask({ from: "service", sort: ["name"], include: { devices: {} } }, "of-red")).records;
  assert.deepEqual(
    page.map((one) => one.moreHidden),
    [["devices"], undefined],
  );
  // The right to a device counts for each of those who ask.
  await change({ devices: { remove: ids(11) } });
  await link([12]);
  assert.deepEqual(await read({}, "editor", "of-red"), { found: [1, 2, 3, 21, 22], more: false, mark: ["devices"] });
  assert.deepEqual(await read({}, "of-red", "editor"), { found: [1, 2, 3, 21, 22], more: false, mark: ["devices"] });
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

test(`${engine}: (S) in an action, \`get\` has what it saved, and a device that it hid itself is hidden`, async (t) => {
  const { make, reading } = await serviceDesk(t);
  await make({ name: "mail", devices: ids(1) });
  await reading(async (data, { build, run }) => {
    const own = data("service");
    await own.update(service, { devices: { add: ids(2) } });
    const { devices, moreHidden } = await own.get(service);
    assert.deepEqual([devices, moreHidden], [ids(1, 2), undefined]);
    await run(
      build.updateTable("device").set({ team: "blue" }).where("workspace_id", "=", acme).where("id", "=", idOf(1)),
    );
    const later = await own.get(service, { lock: true });
    assert.deepEqual([later["devices"], later["moreHidden"]], [ids(2), ["devices"]]);
    const named = await own.get(service, { select: ["name"] });
    assert.deepEqual(named, { id: service, version: 2, name: "mail" });
  }, "of-red");
});

test(`${engine}: (S) a link to a record that is gone is a mark, and never an ID`, async (t) => {
  const { make, link, reading } = await serviceDesk(t, false);
  await make({ devices: ids(1) });
  await link([77]);
  const one = await reading((data) => data("service").get(service), "editor");
  assert.deepEqual([one["devices"], one["moreHidden"]], [ids(1), ["devices"]]);
});

test(`${engine}: a record of several has its links only by \`include\`, and code that reads them otherwise hears it`, async (t) => {
  const { reading, inAction, ask } = await serviceDesk(t);
  const numbers = range(3000, 201);
  await inAction({ action: "service.create" }, async (data) => {
    for (const number of numbers) {
      await data("service").create({ id: idOf(number), name: "a", devices: number % 2 === 0 ? ids(1) : [] });
    }
  });
  await reading(async (data) => {
    const own = data("service");
    const { records } = await own.find({ limit: 1, include: { parts: { include: {} } } });
    const [one] = records;
    assert.deepEqual(
      [Object.keys(one ?? {}).includes("devices"), JSON.stringify(one).includes("devices")],
      [false, false],
    );
    assert.throws(() => one?.["devices"], { name: "TypeError", message: /^devices holds several links\..*include/ });
    const seen: [number, unknown][] = [];
    for await (const each of own.each({ sort: ["id"], include: withDevices })) {
      seen.push([numberOf(each.id), brought(each)]);
    }
    assert.deepEqual(
      seen,
      numbers.map((number) => [number, { found: number % 2 === 0 ? [1] : [], more: false }]),
    );
    // One that comes along is like one of a list.
    await own.update(idOf(3001), { parts: { add: [idOf(3000)] } });
    const { parts } = (await own.get(idOf(3001), { include: { parts: true } })) as unknown as { parts: Page };
    assert.throws(() => parts.records[0]?.["devices"], { name: "TypeError" });
    assert.deepEqual(parts.records[0]?.moreHidden, undefined);
  }, "editor");
  const message = 'It holds several links. Name it under "include", which has a limit.';
  assert.deepEqual(await heard(ask({ from: "service", select: ["name", "devices"] }, "of-red")), {
    ...{ code: "input.invalid", message: `select[1]: ${message}`, fields: ["select[1]"] },
  });
  const inside = { from: "service", include: { parts: { select: ["devices"] } } };
  assert.deepEqual((await heard(ask(inside, "of-red"))).fields, ["include.parts.select[0]"]);
});

test(`${engine}: \`include\` has its own fields, order and limit, on each level and from both sides`, async (t) => {
  const { make, inAction, ask } = await serviceDesk(t);
  await make({ name: "mail", devices: ids(1, 2, 11) });
  const more = { id: idOf(501), name: "web", devices: ids(1, 12), parts: [service] };
  await inAction({ action: "service.create" }, (data) => data("service").create(more));
  const devices = { select: ["team"], sort: ["team", "-id"], limit: 2 };
  const { records } = await ask({ from: "service", sort: ["name"], include: { devices } }, "editor");
  assert.deepEqual(
    records.map((one) => brought(one)),
    [
      { found: [11, 2], more: true },
      { found: [12, 1], more: false },
    ],
  );
  const [mail] = records;
  assert.deepEqual(pageIn(mail, "devices").records[1], { id: idOf(2), version: 1, team: "red" });
  const levels = {
    from: "service",
    where: { field: "name", op: "eq", value: "web" },
    include: { parts: { include: { devices } } },
  };
  const [web] = (await ask(levels, "editor")).records;
  assert.deepEqual(brought(pageIn(web, "parts").records[0]), { found: [11, 2], more: true });
  // From the other side.
  const back = { "service.devices": { select: ["name"], sort: ["-name"], limit: 1 } };
  const ones = (await ask({ from: "device", sort: ["id"], include: back }, "editor")).records;
  assert.deepEqual(
    ones.map((one) => [numberOf(one.id), brought(one, "service.devices"), one.moreHidden]),
    [
      [1, { found: [501], more: true }, undefined],
      [2, { found: [500], more: false }, undefined],
      [3, { found: [], more: false }, undefined],
      [11, { found: [500], more: false }, undefined],
      [12, { found: [501], more: false }, undefined],
      [13, { found: [], more: false }, undefined],
    ],
  );
  // One that is hidden is not there, and nothing says so.
  const [first] = (
    await ask({ from: "device", sort: ["id"], include: { "service.devices": { limit: 1 } } }, "sees-mail")
  ).records;
  assert.deepEqual([brought(first, "service.devices"), first?.moreHidden], [{ found: [500], more: false }, undefined]);
  const large = { from: "service", limit: 200, include: { devices: { limit: 50 } } };
  assert.equal((await heard(ask(large, "editor"))).code, "data.query_too_large");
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

test(`${engine}: in code, a list of links without a limit is complete from both sides`, async (t) => {
  const { make, addDevices, inAction, reading } = await serviceDesk(t);
  await addDevices(acme, range(2001, 60), () => "red");
  await make({ name: "mail", devices: ids(...range(2001, 60)) });
  await inAction({ action: "service.create" }, async (data) => {
    for (const number of range(501, 30)) {
      await data("service").create({ id: idOf(number), name: `n${number}`, devices: ids(2001) });
    }
  });
  await reading(async (data) => {
    const [one] = (await data("service").find({ where, include: withDevices })).records;
    assert.deepEqual(brought(one), { found: range(2001, 60), more: false });
    const device = await data("device").get(idOf(2001), { include: { "service.devices": { select: ["name"] } } });
    const { found, more } = brought(device, "service.devices");
    assert.deepEqual([found.length, more], [31, false]);
  }, "editor");
});
