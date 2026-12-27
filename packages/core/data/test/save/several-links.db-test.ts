// Saving a field that points to several records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { acme } from "./support/desk.ts";
import { by, idOf, type Role, service, serviceDesk } from "./support/several-links.ts";

const ids = (...numbers: number[]) => numbers.map(idOf);
/** All that somebody hears of a refusal. */
const heard = async (work: Promise<unknown>) => {
  const error = await work.then(
    (value) => assert.fail(`It was saved: ${JSON.stringify(value)}`),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof DataError, String(error));
  return { code: error.code, message: error.message, fields: error.fields, current: error.current };
};
const codeOf = async (work: Promise<unknown>) => (await heard(work)).code;
const named = async (work: Promise<unknown>) => {
  const { code, fields } = await heard(work);
  return [code, ...fields];
};
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);

test(`${engine}: a new record gets its links, also one to itself, and sent again in another order it is the same record`, async (t) => {
  const { make, now, entries, inAction } = await serviceDesk(t);
  assert.deepEqual(await make({ name: "mail", devices: ids(11, 1, 2), parts: [service] }), { id: service, version: 1 });
  assert.deepEqual(await now(), { links: [1, 2, 11], version: 1, edit: 1 });
  assert.deepEqual(await entries(), [{ version: 1, gone: [], come: [1, 2, 11] }]);
  const again = { name: "mail", devices: ids(2, 11, 1), parts: [service] };
  assert.deepEqual(await make(again), { id: service, version: 1 });
  assert.equal(await codeOf(make({ ...again, devices: ids(2, 11) })), "data.conflict");
  const other = await inAction({ action: "service.create" }, (data) => data("service").create({ name: "web" }));
  assert.equal(other.version, 1);
});

test(`${engine}: single links leave what others have open as it is, and one that changes nothing is not saved`, async (t) => {
  const { make, change, now, entries } = await serviceDesk(t);
  await make({ name: "mail", devices: ids(1) });
  assert.deepEqual(await change({ devices: { add: ids(3, 2) } }), { version: 2 });
  assert.deepEqual(await now(), { links: [1, 2, 3], version: 2, edit: 1 });
  assert.deepEqual(await change({ devices: { add: ids(11), remove: ids(1) } }), { version: 3 });
  // Somebody has had the service open since version 1. A new name is no conflict with links, and the whole version is.
  assert.equal(await codeOf(change({ name: "post" }, { version: 1 })), "data.version_conflict");
  assert.deepEqual(await change({ name: "post" }, { expectedEditVersion: 1 }), { version: 4 });
  assert.deepEqual(await now(), { links: [2, 3, 11], version: 4, edit: 4 });
  for (const nothing of [{ add: ids(2) }, { remove: ids(1) }, { add: ids(3), remove: ids(12) }, { add: [] }]) {
    assert.deepEqual(await change({ devices: nothing }), { version: 4 });
  }
  assert.deepEqual(await change({ name: "web", devices: { remove: ids(2) } }, { version: 4 }), { version: 5 });
  assert.deepEqual(await now(), { links: [3, 11], version: 5, edit: 5 });
  assert.deepEqual(await entries(), [
    { version: 1, gone: [], come: [1] },
    { version: 2, gone: [], come: [2, 3] },
    { version: 3, gone: [1], come: [11] },
    { version: 4, gone: undefined, come: undefined },
    { version: 5, gone: [2], come: [] },
  ]);
});

test(`${engine}: (S) of two who each add a device at the same moment, nobody loses a link`, async (t) => {
  const { make, inAction, now, entries, elsewhere } = await serviceDesk(t);
  await make({ devices: ids(1) });
  const add = (number: number, on?: typeof elsewhere) =>
    inAction({}, (data) => data("service").update(service, { devices: { add: ids(number) } }), on);
  await Promise.all([add(2), add(11, elsewhere), add(3), add(12, elsewhere)]);
  assert.deepEqual(await now(), { links: [1, 2, 3, 11, 12], version: 5, edit: 1 });
  assert.deepEqual(
    (await entries()).map(({ version }) => version),
    [1, 2, 3, 4, 5],
  );
});

test(`${engine}: (S) a whole list needs the version, replaces what each of them may see, and gives no sign of the others`, async (t) => {
  const answers = [];
  for (const hidden of [[11], [11, 12, 13]]) {
    const { make, change, now, entries, database } = await serviceDesk(t);
    await make({ devices: ids(1, 2, ...hidden) });
    const list = { devices: ids(2, 3) };
    answers.push([
      await heard(change(list, undefined, "of-red")),
      await heard(change(list, { expectedEditVersion: 1 }, "of-red")),
      await heard(change(list, { version: 2 }, "of-red")),
      await change(list, { version: 1 }, "of-red"),
      await change(list, { version: 2 }, "of-red"),
    ]);
    assert.deepEqual(await now(), { links: [2, 3, ...hidden], version: 2, edit: 2 });
    assert.deepEqual((await entries()).slice(1), [{ version: 2, gone: [1], come: [3], whole: true }]);
    // An agent acts for a member: only what both of them see is replaced.
    await database.transaction(acme, ({ build, run }) =>
      run(build.updateTable("device").set({ team: "high" }).where("workspace_id", "=", acme).where("id", "=", idOf(3))),
    );
    await change({ devices: [] }, { version: 2 }, "editor", "of-the-flat");
    assert.deepEqual((await now()).links, [3]);
  }
  assert.deepEqual(answers[0], answers[1]);
  const [codes = []] = answers.map((all) => all.map((one) => ("code" in one ? one.code : one.version)));
  assert.deepEqual(codes, [...Array(2).fill("data.version_required"), "data.version_conflict", 2, 2]);
});

test(`${engine}: (S) a target that is hidden, gone, of another company or unknown is never there, linked or not`, async (t) => {
  const { make, change, now, inAction } = await serviceDesk(t);
  await make({ devices: ids(1, 11) });
  await inAction({ action: "device.delete" }, (data) => data("device").delete(idOf(13), { version: 1 }));
  const before = await now();
  const answers = [];
  // 11 is linked and hidden, 12 only hidden, 13 deleted, 99 of the other company, and nobody has 77.
  for (const number of [11, 12, 13, 99, 77]) {
    for (const devices of [
      { add: ids(number) },
      { remove: ids(number) },
      { add: ids(2), remove: ids(number) },
      ids(1, number),
    ]) {
      answers.push(await heard(change({ devices }, { version: 1 }, "of-red")));
    }
    const id = idOf(501);
    const making = { action: "service.create", bearers: by("of-red") };
    answers.push(await heard(inAction(making, (data) => data("service").create({ id, devices: ids(number) }))));
  }
  const expected = {
    code: "data.not_found",
    message: "There is no such record.",
    fields: ["devices"],
    current: undefined,
  };
  assert.deepEqual(answers, Array(25).fill(expected));
  assert.deepEqual(await now(), before);
});

test(`${engine}: (S) whoever may not change or not read the field hears it before any link is looked at, also at the limit`, async (t) => {
  const { make, change, now, entries, addDevices, link, inAction } = await serviceDesk(t);
  await make({ name: "shut", devices: ids(1) });
  const denied = ["access.field_denied", "devices"];
  const unlinked = { devices: { add: ids(2) } };
  const linked = { devices: { add: ids(1) } };
  for (const devices of [unlinked, linked, { devices: { remove: ids(1) } }, { devices: ids(1) }]) {
    assert.deepEqual(await named(change(devices, { version: 1 }, "namer")), denied);
  }
  const blindly = async (...some: Role[]) => [
    await heard(change(unlinked, undefined, ...some)),
    await heard(change(linked, undefined, ...some)),
    await heard(change({ devices: { remove: ids(1) } }, undefined, ...some)),
    await heard(change({ devices: { remove: ids(77) } }, undefined, ...some)),
    await heard(
      inAction({ bearers: by(...some), action: "service.sweep" }, (data) => data("service").update(service, linked)),
    ),
  ];
  const few = await blindly("blind");
  assert.deepEqual(new Set(few.map(({ code, fields }) => [code, ...fields].join(" "))), new Set([denied.join(" ")]));
  assert.equal(new Set(few.map((one) => JSON.stringify(one))).size, 1);
  // The right counts on the record before the change, also if the change would give it.
  assert.deepEqual(await blindly("blind-when-shut"), few);
  assert.deepEqual(await named(change({ ...linked, name: "open" }, { version: 1 }, "blind-when-shut")), denied);

  await addDevices(acme, range(2001, 1001), () => "red");
  await link(range(2001, 998));
  assert.deepEqual(await blindly("blind"), few);
  await link([2999]);
  assert.equal((await now()).links.length, 1000);
  assert.deepEqual(await blindly("blind"), few);

  // A list counts as a change also if it is the same, and nothing tells whether something in it was linked.
  const list = (last: number) => ({ devices: ids(1, ...range(2001, 998), last) });
  assert.deepEqual(await change(list(2999), { version: 1 }, "blind"), { version: 2 });
  assert.deepEqual((await entries()).at(-1), { version: 2, gone: [], come: [], whole: true });
  assert.deepEqual(await change(list(3000), { version: 2 }, "blind"), { version: 3 });
  assert.deepEqual((await entries()).at(-1), { version: 3, gone: [2999], come: [3000], whole: true });
});

test(`${engine}: a field points to 1,000 records at most, and that is told after everything else`, async (t) => {
  const { make, change, now, addDevices, link, set, inAction } = await serviceDesk(t);
  const many = range(2001, 1005);
  await addDevices(acme, many, () => "red");
  const tooMany = {
    code: "data.too_many_links",
    message: "A field points to 1000 records at most.",
    fields: [],
    current: undefined,
  };
  assert.deepEqual(await heard(make({ devices: ids(...many.slice(0, 1001)) })), tooMany);
  await make({ name: "mail", devices: ids(11, ...many.slice(0, 999)) });
  const [last = 0, other = 0] = many.slice(-2);
  const one = { devices: { add: ids(last) } };
  // One of the 1,000 is hidden from the second role.
  assert.deepEqual(await heard(change(one)), tooMany);
  assert.deepEqual(await heard(change(one, undefined, "of-red")), tooMany);
  assert.deepEqual(await heard(change({ devices: ids(...many.slice(0, 1000)) }, { version: 1 }, "of-red")), tooMany);
  assert.deepEqual(await change({ devices: { add: ids(last), remove: ids(2001) } }), { version: 2 });

  // It counts after each change, not at the end of the action.
  const swap = (first: object, second: object) =>
    inAction({ action: "service.sweep" }, async (data) => {
      await data("service").update(service, { devices: first });
      return data("service").update(service, { devices: second });
    });
  assert.equal(await codeOf(swap({ add: ids(other) }, { remove: ids(2002) })), "data.too_many_links");
  await swap({ remove: ids(2002) }, { add: ids(other) });
  assert.deepEqual([(await now()).links.length, (await now()).version], [1000, 3]);

  // Whatever else is wrong is told first.
  const over = { devices: { add: ids(2002) } };
  assert.equal(await codeOf(change({ devices: { add: ids(2002, 77) } })), "data.not_found");
  assert.equal(await codeOf(change(over, { version: 1 })), "data.version_conflict");
  assert.equal(await codeOf(change({ ...over, name: "kept" }, { version: 3 })), "access.restricted");
  assert.equal(await codeOf(change({ ...over, name: "web" }, { version: 3 }, "of-mail")), "access.denied");
  await set({ status: "st_shut" });
  assert.equal(await codeOf(change(over)), "data.locked");
  await set({ status: "st_open" });

  // Above the limit, it can only get smaller or stay.
  await link([2001, 2002]);
  assert.deepEqual(await heard(change({ devices: { add: ids(2003, 1) } })), tooMany);
  await change({ devices: { add: ids(1), remove: ids(2003) } });
  await change({ devices: { remove: ids(1) } });
  assert.equal((await now()).links.length, 1001);
});

test(`${engine}: the changes of one action are one entry, which says whether a whole list was given`, async (t) => {
  const { make, inAction, entries, now } = await serviceDesk(t);
  await make({ devices: ids(1, 2) });
  const each = (...all: object[]) =>
    inAction({ action: "service.sweep" }, async (data) => {
      await data("service").get(service, { lock: true });
      for (const devices of all) {
        await data("service").update(service, { devices });
      }
    });
  await each({ add: ids(3) }, { remove: ids(1) }, { add: ids(11) }, { remove: ids(11) });
  await each({ add: ids(1) }, ids(1, 12));
  await each({ add: ids(13) }, { remove: ids(13) });
  await each(ids(12, 1));
  assert.deepEqual(await now(), { links: [1, 12], version: 4, edit: 3 });
  assert.deepEqual(await entries(), [
    { version: 1, gone: [], come: [1, 2] },
    { version: 2, gone: [1], come: [3] },
    { version: 3, gone: [2, 3], come: [1, 12], whole: true },
  ]);
});

test(`${engine}: (S) of a link and the deletion of its target, the first one counts, and no link leads to nobody`, async (t) => {
  const { make, inAction, now, elsewhere } = await serviceDesk(t);
  await make({ devices: [] });
  const drop = (number: number) =>
    inAction({ action: "device.delete" }, (data) => data("device").delete(idOf(number), { version: 1 }), elsewhere);
  const late = inAction({}, async (data, session, save) => {
    await save.load([{ collection: "service", id: service, readers: by("editor") }]);
    // It was there when somebody looked for it, and is gone before the link is written.
    const lookedAt = session.rows;
    let isGone = false;
    Object.assign(session, {
      rows: async (...asked: Parameters<typeof lookedAt>) => {
        const found = await lookedAt(...asked);
        if (!isGone && found.some((row) => Object.values(row).includes(idOf(2)))) {
          isGone = true;
          await drop(2);
        }
        return found;
      },
    });
    return data("service").update(service, { devices: { add: ids(2) } });
  });
  assert.deepEqual(await named(late), ["data.not_found", "devices"]);
  await inAction({}, (data) => data("service").update(service, { devices: { add: ids(3) } }));
  await assert.rejects(drop(3));
  assert.deepEqual((await now()).links, [3]);
});

test(`${engine}: code hears of a wrong value what a request hears`, async (t) => {
  const { make, change } = await serviceDesk(t);
  const list = 'Expected: a list of IDs, or an object with "add", "remove" or both.';
  assert.equal((await heard(make({ devices: { add: ids(1) } }))).message, "devices: Expected: a list of IDs.");
  await make({});
  const wrong: [unknown, string][] = [
    [ids(1, 2, 1), "The ID at [2] stands twice."],
    [{ add: ids(1), remove: ids(1) }, "The ID at remove[0] stands twice."],
    ...[null, {}, "1", { unavailable: true }].map((one): [unknown, string] => [one, list]),
    [range(1, 10_001).map(idOf), "Expected: at most 10000 IDs."],
  ];
  for (const [devices, message] of wrong) {
    const { code, message: told, fields } = await heard(change({ devices }, { version: 1 }));
    assert.deepEqual([code, told, fields], ["input.invalid", `devices: ${message}`, ["devices"]]);
  }
});

test(`${engine}: a record that never changes keeps the links that it was made with`, async (t) => {
  const { inAction } = await serviceDesk(t);
  const id = idOf(600);
  await inAction({ action: "report.create" }, (data) => data("report").create({ id, devices: ids(1, 2) }));
  const refused = (devices: object) =>
    codeOf(inAction({ action: "report.update" }, (data) => data("report").update(id, { devices }, { version: 1 })));
  for (const devices of [{ add: ids(3) }, { remove: ids(1) }, ids(1)]) {
    assert.equal(await refused(devices), "data.append_only");
  }
});
