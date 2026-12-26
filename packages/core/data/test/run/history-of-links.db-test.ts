// What the history of a record says of a field with several links.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HistoryPage } from "@unpublished/contracts";
import { collect, writeHistory } from "../../src/history/history.ts";
import { acme, now } from "../save/support/desk.ts";
import { idOf, type Role, service, serviceDesk } from "../save/support/several-links.ts";
import { engine } from "../support/database.ts";

type Desk = Awaited<ReturnType<typeof serviceDesk>>;
const ids = (...numbers: number[]) => numbers.map(idOf);
const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);
const historyFor = ({ reading }: Desk, options: object, ...roles: Role[]): Promise<HistoryPage> =>
  reading((data) => data("service").history(service, options), ...roles);
/** Of each entry, what it says of the devices. */
const devicesIn = ({ entries }: HistoryPage) =>
  entries.map(({ fields }) => {
    const { field: _, ...said } = fields.find(({ field }) => field === "devices") ?? { field: "" };
    return said;
  });
const versionsIn = ({ entries }: HistoryPage) => entries.map(({ version }) => version);

/** Entries as an action leaves them, without a change of the record itself. */
const write = (
  { database }: Desk,
  changes: readonly { version: number; field: string; links?: [string[], string[]] }[],
) =>
  database.transaction(acme, async (session) => {
    for (const [index, { version, field, links }] of changes.entries()) {
      const history = collect();
      const [old, come] = links ?? ["a", "b"];
      history.add({
        ...{ collection: { owner: "app", id: "col_service", mode: "normal" }, id: service, kind: "update" },
        ...{ version, part: 0 },
        fields: [{ field: { owner: "app", id: `fld_${field}` }, old, now: come, ...(links && { links: true }) }],
      });
      const head = { id: idOf(20_000 + index), now, action: "service.sweep", cause: "request" } as const;
      await writeHistory(session, head, [{ name: "service.sweep" }], history.runs());
    }
  });

test(`${engine}: (S) an entry has the links that came and went, and one mark for a hidden one as for a hundred and for one that is gone`, async (t) => {
  const pages = [];
  for (const hidden of [[], [11], range(2001, 100), [77]]) {
    const desk = await serviceDesk(t);
    await desk.addDevices(acme, range(2001, 100), () => "blue");
    await desk.make({ devices: ids(1) });
    await write(desk, [
      { version: 2, field: "devices", links: [ids(1), ids(2, 3, ...hidden)] },
      { version: 3, field: "devices", links: [ids(2, ...hidden), []] },
      { version: 4, field: "devices", links: [ids(...hidden), []] },
    ]);
    pages.push(await historyFor(desk, {}, "of-red"));
  }
  const [none, ...others] = pages;
  assert.ok(none);
  // Without a hidden link, the last one changes nothing, so there is no entry.
  assert.deepEqual(devicesIn(none), [
    { added: [], removed: ids(2) },
    { added: ids(2, 3), removed: ids(1) },
    { added: ids(1), removed: [] },
  ]);
  const [one, hundred, gone] = others;
  assert.ok(one);
  assert.deepEqual(devicesIn(one), [
    { added: [], removed: [], unavailable: true },
    { added: [], removed: ids(2), unavailable: true },
    { added: ids(2, 3), removed: ids(1), unavailable: true },
    { added: ids(1), removed: [] },
  ]);
  assert.deepEqual([hundred, gone], [one, one]);
});

test(`${engine}: (S) the rights of today count, for each of those who ask, and a list that changed nothing names nothing`, async (t) => {
  const desk = await serviceDesk(t);
  await desk.make({ devices: ids(1, 11) });
  await desk.change({ devices: ids(1, 11) }, { version: 1 }, "blind");
  const first = async (...roles: Role[]) => devicesIn(await historyFor(desk, {}, ...roles));
  const nothing = { added: [], removed: [] };
  assert.deepEqual(await first("editor"), [nothing, { added: ids(1, 11), removed: [] }]);
  assert.deepEqual(await first("editor", "of-red"), [nothing, { added: ids(1), removed: [], unavailable: true }]);
  // What was red is blue now, and the other way round.
  await desk.database.transaction(acme, async ({ build, run }) => {
    for (const [number, team] of [
      [1, "blue"],
      [11, "red"],
    ] as const) {
      const device = build.updateTable("device").set({ team }).where("workspace_id", "=", acme);
      await run(device.where("id", "=", idOf(number)));
    }
  });
  assert.deepEqual(await first("of-red"), [nothing, { added: ids(11), removed: [], unavailable: true }]);
  // Values that are not kept any more leave nothing behind, and no mark either.
  await desk.database.transaction(acme, ({ build, run }) =>
    run(build.deleteFrom("sys_change_values").where("workspace_id", "=", acme)),
  );
  const { entries } = await historyFor(desk, {}, "of-red");
  assert.deepEqual(
    entries.map(({ kept, fields }) => [kept, fields.filter(({ field }) => field === "devices")]),
    [
      [false, [{ field: "devices" }]],
      [false, [{ field: "devices" }]],
    ],
  );
});

test(`${engine}: (S) a record that never changes has the links that it was made with, by the same rules`, async (t) => {
  const { inAction, reading } = await serviceDesk(t);
  await inAction({ action: "report.create" }, async (data) => {
    await data("report").create({ id: idOf(600), devices: ids(1, 11) });
    await data("report").create({ id: idOf(601), devices: ids(1) });
  });
  const made = async (number: number) => {
    const { entries } = await reading((data) => data("report").history(idOf(number)), "of-red");
    return entries.map(({ kind, kept, fields }) => ({ kind, kept, fields }));
  };
  const all = { field: "devices", added: ids(1), removed: [] };
  assert.deepEqual(await made(600), [{ kind: "create", kept: true, fields: [{ ...all, unavailable: true }] }]);
  assert.deepEqual(await made(601), [{ kind: "create", kept: true, fields: [all] }]);
});

test(`${engine}: (S) a page ends at 10,000 IDs that it gives, or after 1,000 entries, and what is hidden never makes it shorter`, async (t) => {
  const desk = await serviceDesk(t);
  await desk.addDevices(acme, range(2001, 1000), () => "blue");
  await desk.make({ devices: [] });
  // A list changes 2,000 links at most, so one entry alone never has more than 10,000.
  const thousand = ids(...range(2001, 1000));
  await write(desk, [
    ...range(2, 1000).map((version) => ({ version, field: "name" })),
    ...range(1002, 11).map((version) => ({ version, field: "devices", links: [[], thousand] as [string[], string[]] })),
  ]);
  const newest = range(1002, 11).reverse();
  const first = await historyFor(desk, { limit: 100 }, "sees-links");
  assert.deepEqual([versionsIn(first), first.more, first.next], [newest.slice(0, 10), true, 1003]);
  // The one that is left, and 999 of those with a name, which this reader does not get.
  const second = await historyFor(desk, { limit: 100, before: 1003 }, "sees-links");
  assert.deepEqual([versionsIn(second), second.more, second.next], [[1002], true, 3]);
  const third = await historyFor(desk, { limit: 100, before: 3 }, "sees-links");
  assert.deepEqual([versionsIn(third), third.more], [[1], false]);
  // Whoever sees none of the devices gets as many entries as if there were no links.
  const hidden = await historyFor(desk, { limit: 100 }, "sees-links", "of-red");
  assert.deepEqual([versionsIn(hidden), hidden.more, hidden.next], [newest, true, 13]);
  const few = await historyFor(desk, { limit: 5 }, "sees-links");
  assert.deepEqual([versionsIn(few), few.more, few.next], [newest.slice(0, 5), true, 1008]);
  // Without the entries with a name, all of them are looked at, and the IDs alone end the page.
  await desk.database.transaction(acme, ({ build, run }) =>
    run(
      build
        .deleteFrom("sys_change")
        .where("workspace_id", "=", acme)
        .where("version", ">", 1)
        .where("version", "<", 1002),
    ),
  );
  const alone = await historyFor(desk, { limit: 100 }, "sees-links");
  assert.deepEqual([versionsIn(alone), alone.more, alone.next], [newest.slice(0, 10), true, 1003]);
  const rest = await historyFor(desk, { limit: 100, before: 1003 }, "sees-links");
  assert.deepEqual([versionsIn(rest), rest.more], [[1002, 1], false]);
});
