// Saving a field that points to several records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Seen } from "@unpublished/contracts";
import { DataError } from "../../src/save/save.ts";
import { engine, onceOf } from "../support/database.ts";
import { preparedBy } from "../support/prepared-by.ts";
import { acme } from "./support/desk.ts";
import { by, idOf, type Role, service, serviceDesk } from "./support/several-links.ts";

const once = onceOf(test);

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
const named = async (work: Promise<unknown>) => {
  const { code, fields } = await heard(work);
  return [code, ...fields];
};
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);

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

once(
  `${engine}: (S) a whole list needs the version, replaces what each of them may see, and gives no sign of the others`,
  async (t) => {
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
        run(
          build.updateTable("device").set({ team: "high" }).where("workspace_id", "=", acme).where("id", "=", idOf(3)),
        ),
      );
      await change({ devices: [] }, { version: 2 }, "editor", "of-the-flat");
      assert.deepEqual((await now()).links, [3]);
    }
    assert.deepEqual(answers[0], answers[1]);
    const [codes = []] = answers.map((all) => all.map((one) => ("code" in one ? one.code : one.version)));
    assert.deepEqual(codes, [...Array(2).fill("data.version_required"), "data.version_conflict", 2, 2]);
  },
);

once(
  `${engine}: (S) a target that is hidden, gone, of another company or unknown is never there, linked or not`,
  async (t) => {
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
      message: "There is no such record, or you may not see it.",
      fields: ["devices"],
      current: undefined,
    };
    assert.deepEqual(answers, Array(25).fill(expected));
    assert.deepEqual(await now(), before);
  },
);

once(
  `${engine}: (S) whoever may not change or not read the field hears it before any link is looked at, also at the limit`,
  async (t) => {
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
  },
);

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
    const rows = (async (...asked: Parameters<typeof lookedAt>) => {
      const found = await lookedAt(...asked);
      if (!isGone && found.some((row) => Object.values(row).includes(idOf(2)))) {
        isGone = true;
        await drop(2);
      }
      return found;
    }) as typeof lookedAt;
    Object.assign(session, { rows, prepared: preparedBy(rows) });
    return data("service").update(service, { devices: { add: ids(2) } });
  });
  assert.deepEqual(await named(late), ["data.not_found", "devices"]);
  await inAction({}, (data) => data("service").update(service, { devices: { add: ids(3) } }));
  await assert.rejects(drop(3));
  assert.deepEqual((await now()).links, [3]);
});

test(`${engine}: (S) with a right for services whose devices are all red, nobody changes one with another device, or takes the last one away`, async (t) => {
  const { make, change, now, link, set, inAction } = await serviceDesk(t);
  const denied = ["access.denied"];
  const sees = by("keeps-red", "of-red"); // One of them sees only red devices, and the rule counts the others too.
  const rename = (name: string, version: number) =>
    inAction({ bearers: sees }, (data) => data("service").update(service, { name }, { version }));
  assert.deepEqual(await named(make({}, { bearers: by("keeps-red") })), denied);
  await make({ devices: ids(1) }, { bearers: by("keeps-red") });
  assert.deepEqual(await rename("first", 1), { version: 2 });
  for (const devices of [{ add: ids(11) }, { remove: ids(1) }, { add: ids(11), remove: ids(1) }]) {
    assert.deepEqual(await named(change({ devices }, undefined, "keeps-red")), denied);
  }
  assert.deepEqual(await now(), { links: [1], version: 2, edit: 2 });
  assert.deepEqual(await change({ devices: { add: ids(2), remove: ids(1) } }, undefined, "keeps-red"), { version: 3 });
  await link([11]);
  assert.deepEqual(await named(rename("second", 3)), denied);

  // The right holds for a draft. What it is asked of the service that is no draft any more has to know the hidden device too.
  await set({ name: "draft" });
  const asDraft = (values: Readonly<Record<string, unknown>>, seen?: Seen) =>
    inAction({ bearers: by("drafts-or-red", "of-red") }, (data) => data("service").update(service, values, seen));
  assert.deepEqual(await asDraft({ devices: { add: ids(3) } }), { version: 4 });
  for (const devices of [{ add: ids(1) }, ids(2, 3)]) {
    assert.deepEqual(await named(asDraft({ name: "final", devices }, { version: 4 })), denied);
  }
  assert.deepEqual(await now(), { links: [2, 3, 11], version: 4, edit: 2 });
});

test(`${engine}: (S) a rule that comes back to the changed service by a detour meets it as it will be`, async (t) => {
  const { make, inAction, change } = await serviceDesk(t);
  const part = idOf(501);
  await inAction({ action: "service.create" }, (data) => data("service").create({ id: part, name: "part" }));
  await make({ parts: [part] });
  assert.deepEqual(await change({ name: "open" }, { version: 1 }, "keeps-open"), { version: 2 });
  assert.deepEqual(await named(change({ name: "shut" }, { version: 2 }, "keeps-open")), ["access.denied"]);
  assert.deepEqual(await change({ name: "shut", parts: { remove: [part] } }, { version: 2 }, "keeps-open"), {
    version: 3,
  });
  assert.deepEqual(await named(change({ parts: { add: [part] } }, undefined, "keeps-open")), ["access.denied"]);
  // The service as its own part.
  assert.deepEqual(await named(change({ parts: { add: [service] } }, undefined, "keeps-open")), ["access.denied"]);
  assert.deepEqual(await change({ name: "open", parts: { add: [service] } }, { version: 3 }, "keeps-open"), {
    version: 4,
  });
});
