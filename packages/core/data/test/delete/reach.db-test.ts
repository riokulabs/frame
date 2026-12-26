// What a deletion takes along, what holds it back and what only loses its link (RFC 25 rules 1 to 6, 8, 17, 18 and 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/error.ts";
import { acme, anaId, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { deletingFor, type Given, later, link, modelOf, state, text } from "./support/deleting.ts";

const helpdesk = modelOf(
  {
    team: [text("name")],
    ticket: [text("title"), link("team", "team", "unlink"), state("status")],
    message: [link("ticket", "ticket", "cascade", true)],
    task: [link("ticket", "ticket", "cascade", true), state("status")],
  },
  ["message"],
);
const refusedWith = (code: string, message: string) => (error: unknown) => {
  assert.ok(error instanceof DataError, String(error));
  assert.deepEqual([error.code, error.message, error.fields, error.current], [code, message, [], undefined]);
  return true;
};
const open = { status: "st_open" };

test(`${engine}: S-049.3: a ticket goes with its messages and tasks, and then its team leaves only empty links`, async (t) => {
  const { add, remove, rows } = await deletingFor(t, helpdesk);
  const [blue, ticket, second, third] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
  const [hello, answer, week, call, visit] = [5, 6, 7, 8, 9].map(idOf) as [string, string, string, string, string];
  await add(acme, [
    { collection: "team", id: blue, values: { name: "Blue" } },
    { collection: "ticket", id: ticket, values: { title: "1041", team: blue, ...open } },
    { collection: "ticket", id: second, values: { title: "1042", team: blue, ...open } },
    // Its state locks it, and it loses the link all the same.
    { collection: "ticket", id: third, values: { title: "1043", team: blue, status: "st_shut" } },
    ...[hello, answer].map((id) => ({ collection: "message", id, values: { ticket } })),
    ...[week, call, visit].map((id) => ({ collection: "task", id, values: { ticket, ...open } })),
  ]);
  const lastWeek = await remove(acme, "task", week);
  const first = await remove(acme, "ticket", ticket);
  const trashOf = async () =>
    ((await rows(acme))["sys_trash"] ?? [])
      .map(({ record, deletion, along_with, version, at }) => [record, deletion, along_with, version, at])
      .toSorted();
  const gone = [
    [ticket, first, null, 2, later],
    ...[hello, answer].map((id) => [id, first, ticket, 2, later]),
    [week, lastWeek, null, 2, later],
    ...[call, visit].map((id) => [id, first, ticket, 2, later]),
  ];
  assert.deepEqual(await trashOf(), gone);

  const last = await remove(acme, "team", blue);
  assert.deepEqual(await trashOf(), [[blue, last, null, 2, later], ...gone]);
  const all = await rows(acme);
  assert.deepEqual([all["message"], all["task"], all["team"]], [undefined, undefined, undefined]);
  assert.deepEqual(
    all["ticket"]?.map((row) => [row["id"], row["team_id"], row["version"], row["edit_version"], row["updated_by"]]),
    [second, third].map((id) => [id, null, 2, 2, anaId]),
  );
  // The ticket in the trash keeps its team, and this deletion did not take that away.
  const kept = all["sys_trash"]?.find(({ record }) => record === ticket);
  assert.equal(Object(kept?.["values"])["app.fld_team"], blue);
  const lost = { workspace_id: acme, deletion: last, target: blue, field: "app.fld_team", version: 2 };
  assert.deepEqual(
    all["sys_trash_link"],
    [second, third].map((record) => ({ ...lost, record })),
  );
  const changes = (all["sys_change"] ?? []).filter(({ commit }) => commit === last);
  assert.deepEqual(changes.map(({ record, kind, version }) => [record, kind, version]).toSorted(), [
    [blue, "delete", 2],
    [second, "update", 2],
    [third, "update", 2],
  ]);
  const values = (all["sys_change_values"] ?? []).filter(({ record }) => record === second);
  const [old, empty] = Object(values[0]?.["values"])["app.fld_team"];
  assert.deepEqual([values.length, old, empty], [1, { value: blue }, { value: null }]);
});

test(`${engine}: S-049.3: 500 records go at once and 501 do not, and one that is locked holds all of them`, async (t) => {
  const { add, set, remove, rows } = await deletingFor(t, helpdesk);
  const [many, more, held] = [1, 2, 3].map(idOf) as [string, string, string];
  const tasks = (ticket: string, first: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...{ collection: "task", id: idOf(first + index), values: { ticket, ...open } },
    }));
  await add(acme, [
    ...[many, more, held].map((id) => ({ collection: "ticket", id, values: { ...open } })),
    ...[...tasks(many, 1000, 499), ...tasks(more, 2000, 500), ...tasks(held, 3000, 2)],
  ]);
  await remove(acme, "ticket", many);
  const before = await rows(acme);
  assert.deepEqual([before["sys_trash"]?.length, before["task"]?.length], [500, 502]);
  const tooMany = refusedWith("data.too_many_records", "One action changes 500 records at most.");
  await assert.rejects(remove(acme, "ticket", more), tooMany);
  await set(acme, { collection: "task", id: idOf(3001), values: { status: "st_shut" } });
  const locked = refusedWith("data.locked", "This record of task is locked by its state.");
  await assert.rejects(remove(acme, "ticket", held), locked);
  await set(acme, { collection: "task", id: idOf(3001), values: { status: "st_newer" } });
  const unknown = "This record of task is in a state that only a newer release knows.";
  await assert.rejects(remove(acme, "ticket", held), refusedWith("migration.unknown_state", unknown));
  await set(acme, { collection: "task", id: idOf(3001), values: open });
  assert.deepEqual(await rows(acme), before);
});

test(`${engine}: (S) S-049.3: a task that is added while its ticket is deleted is never left alone`, async (t) => {
  const { add, remove, rows } = await deletingFor(t, helpdesk);
  const rounds = Array.from({ length: 100 }, (_, index) => ({ ticket: idOf(1000 + index), task: idOf(2000 + index) }));
  await add(
    acme,
    rounds.map(({ ticket }) => ({ collection: "ticket", id: ticket, values: open })),
  );
  let refused = 0;
  for (const [index, { ticket, task }] of rounds.entries()) {
    const adding = async () => {
      await new Promise((go) => setTimeout(go, index % 5));
      await add(acme, [{ collection: "task", id: task, values: { ticket, ...open } }]);
    };
    const [deleted, added] = await Promise.allSettled([remove(acme, "ticket", ticket), adding()]);
    assert.equal(deleted.status, "fulfilled", String(deleted.status === "rejected" && deleted.reason));
    if (added.status === "rejected") {
      assert.ok(added.reason instanceof DataError && added.reason.code === "data.not_found", String(added.reason));
      refused += 1;
    }
  }
  const all = await rows(acme);
  assert.deepEqual([all["ticket"], all["task"]], [undefined, undefined]);
  assert.equal(all["sys_trash"]?.length, 200 - refused);
});

/** Every kind of relation, also to the same collection and in circles. */
const graph = modelOf(
  {
    box: [link("within", "box", "cascade"), link("beside", "box", "unlink"), link("needs", "item", "restrict")],
    item: [link("box", "box", "cascade", true), link("spare", "box", "unlink"), link("like", "item", "restrict")],
    log: [link("item", "item", "cascade", true)],
  },
  ["log"],
);
const kinds: Readonly<Record<string, "cascade" | "unlink" | "restrict">> = {
  ...{ within: "cascade", beside: "unlink", needs: "restrict" },
  ...{ box: "cascade", spare: "unlink", like: "restrict", item: "cascade" },
};
const [boxes, items, logs] = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10],
].map((all) => all.map(idOf)) as [string[], string[], string[]];
type GraphRecord = Given & { readonly values: Readonly<Record<string, string | null>> };

/** The same for the same seed, so that a failure can be repeated (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return <T>(all: readonly T[]): T => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return all[Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * all.length)] as T;
  };
}
function recordsFrom(seed: number): readonly GraphRecord[] {
  const random = randomFrom(seed);
  const maybe = (all: readonly string[]) => (random([true, false, false]) ? random(all) : null);
  return [
    ...boxes.map((id) => ({
      ...{ collection: "box", id, values: { within: maybe(boxes), beside: maybe(boxes), needs: maybe(items) } },
    })),
    ...items.map((id) => ({
      ...{ collection: "item", id, values: { box: random(boxes), spare: maybe(boxes), like: maybe(items) } },
    })),
    ...logs.map((id) => ({ collection: "log", id, values: { item: random(items) } })),
  ];
}

/** By going over all records again and again, until nothing is new. */
function workedOut(records: readonly GraphRecord[], root: string) {
  const gone = new Set([root]);
  const pointing = (kind: string, { values }: GraphRecord) =>
    Object.entries(values).filter(([name, to]) => kinds[name] === kind && to !== null && gone.has(to));
  for (let before = 0; before < gone.size; ) {
    before = gone.size;
    for (const one of records) {
      if (pointing("cascade", one).length > 0) {
        gone.add(one.id);
      }
    }
  }
  const staying = records.filter(({ id }) => !gone.has(id));
  const [held] = staying
    .filter((one) => pointing("restrict", one).length > 0)
    .map(({ collection }) => collection)
    .sort();
  return {
    gone,
    held,
    lost: staying.flatMap((one) => pointing("unlink", one).map(([name, to]) => [one.id, name, to])),
  };
}

type Rows = Awaited<ReturnType<Awaited<ReturnType<typeof deletingFor>>["rows"]>>;
type Row = Rows[string][number];
interface Case extends ReturnType<typeof workedOut> {
  readonly records: readonly GraphRecord[];
}

/** The records, the trash and the links that were emptied, as the case should leave them. */
function expectedOf({ records, gone, held, lost }: Case) {
  const isGone = (id: string) => held === undefined && gone.has(id);
  const emptied = held === undefined ? lost : [];
  const after = ({ id, values }: GraphRecord) =>
    Object.fromEntries(
      Object.entries(values).map(([name, to]) => [
        name,
        emptied.some(([one, field]) => one === id && field === name) ? null : to,
      ]),
    );
  return {
    there: records
      .filter(({ id }) => !isGone(id))
      .map((one) => [one.id, emptied.some(([id]) => id === one.id) ? 2 : 1, after(one)]),
    trash: records.filter(({ id }) => isGone(id)).map(({ id, values }) => [id, 2, values]),
    links: emptied.map(([id, name, to]) => [id, `app.fld_${name}`, to, 2]).toSorted(),
  };
}

const partsOf = (row: object, of: (name: string) => string | undefined) =>
  Object.fromEntries(
    Object.entries(row).flatMap(([name, value]) => {
      const part = of(name);
      return part === undefined ? [] : [[part, value]];
    }),
  );
const byColumn = (name: string) => (name === "workspace_id" ? undefined : /^(.*)_id$/.exec(name)?.[1]);
const byField = (name: string) => /^app\.fld_(.*)$/.exec(name)?.[1];

const standing = (all: Rows) => ({
  there: ["box", "item", "log"]
    .flatMap((name) => all[name] ?? [])
    .map((row) => [row["id"], row["version"], partsOf(row, byColumn)]),
  trash: (all["sys_trash"] ?? [])
    .map(({ record, version, values }) => [record, version, partsOf(Object(values), byField)])
    .toSorted(),
  links: (all["sys_trash_link"] ?? [])
    .map(({ record, field, target, version }) => [record, field, target, version])
    .toSorted(),
});

/** Whether each was taken along by one that it belongs to, and so on, up to the one that somebody deleted. */
function leadsTo(root: string, trash: readonly Row[], records: readonly GraphRecord[]): boolean {
  const above = new Map(trash.map(({ record, along_with }) => [record, along_with]));
  const belongs = (id: unknown, by: unknown) =>
    Object.entries(records.find((one) => one.id === id)?.values ?? {}).some(
      ([name, to]) => kinds[name] === "cascade" && to === by,
    );
  const leads = (id: unknown, steps = 0): boolean =>
    id === root ? above.get(id) === null : steps < 10 && belongs(id, above.get(id)) && leads(above.get(id), steps + 1);
  return trash.every(({ record }) => leads(record));
}

test(`${engine}: (S) S-049.3: 80 generated cases end as worked out by hand, each beside others with the same IDs`, async (t) => {
  const { add, set, remove, rows } = await deletingFor(t, graph);
  const cases = Array.from({ length: 80 }, (_, seed) => {
    const records = recordsFrom(seed);
    const [collection, id] = seed % 4 === 3 ? ["item", idOf(5)] : ["box", idOf(1)];
    return { workspace: idOf(10_000 + seed), records, collection, id, ...workedOut(records, id) };
  });
  // What a record must have comes with it, and the rest once all of them are there.
  const some = (one: GraphRecord, needed: boolean) => ({
    ...one,
    values: Object.fromEntries(
      Object.entries(one.values).filter(([name]) => ["box", "item"].includes(name) === needed),
    ),
  });
  for (const { workspace, records } of cases) {
    await add(
      workspace,
      records.map((one) => some(one, true)),
    );
    for (const one of records.filter(({ collection }) => collection !== "log")) {
      await set(workspace, some(one, false));
    }
  }
  for (const { workspace, collection, id, held } of cases) {
    const deleting = remove(workspace, collection, id);
    const inUse = refusedWith("data.in_use", `A record of ${held} points to this one.`);
    await (held === undefined ? deleting : assert.rejects(deleting, inUse));
  }
  for (const [seed, one] of cases.entries()) {
    const all = await rows(one.workspace);
    assert.deepEqual(standing(all), expectedOf(one), `seed ${seed}`);
    assert.ok(leadsTo(one.id, all["sys_trash"] ?? [], one.records), `seed ${seed}`);
  }
  // The cases have some of everything.
  const isOf = (fits: (one: (typeof cases)[number]) => boolean) => assert.ok(cases.filter(fits).length > 2);
  isOf(({ held }) => held !== undefined);
  isOf(({ held, gone }) => held === undefined && gone.size > 5);
  isOf(({ held, lost }) => held === undefined && lost.length > 1);
});
