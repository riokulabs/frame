// What a deletion takes along, what holds it back and what only loses its link (RFC 25 rules 1 to 6, 8, 17, 18 and 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/error.ts";
import { acme, anaId, birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { deletingFor, type Given, later } from "./support/deleting.ts";
import { type GraphRecord, graph, kinds, recordsFrom } from "./support/graph.ts";
import { link, modelOf, state, text } from "./support/models.ts";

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

test(`${engine}: (S) S-049.3: a ticket goes with its messages and tasks, and then its team leaves only empty links`, async (t) => {
  const { add, remove, rows } = await deletingFor(t, helpdesk);
  const [blue, ticket, second, third] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
  const [hello, answer, week, call, visit] = [5, 6, 7, 8, 9].map(idOf) as [string, string, string, string, string];
  const records = [
    { collection: "team", id: blue, values: { name: "Blue" } },
    { collection: "ticket", id: ticket, values: { title: "1041", team: blue, ...open } },
    { collection: "ticket", id: second, values: { title: "1042", team: blue, ...open } },
    // Its state locks it, and it loses the link all the same.
    { collection: "ticket", id: third, values: { title: "1043", team: blue, status: "st_shut" } },
    ...[hello, answer].map((id) => ({ collection: "message", id, values: { ticket } })),
    ...[week, call, visit].map((id) => ({ collection: "task", id, values: { ticket, ...open } })),
  ];
  // The other workspace has records with the same IDs.
  await add(acme, records);
  await add(birch, records);
  const theirs = await rows(birch);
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
  assert.deepEqual(await rows(birch), theirs);
});

/** A plugin keeps tickets from being deleted. Of a note, one link holds a task back and the other one can be emptied. */
const strict = {
  team: [text("name")],
  ticket: [text("title"), link("team", "team", "unlink"), state("status")],
  message: [link("ticket", "ticket", "cascade", true)],
  task: [link("ticket", "ticket", "cascade", true), state("status")],
  note: [link("task", "task", "restrict"), link("about", "ticket", "unlink")],
  "csat.survey": [link("ticket", "ticket", "restrict")],
};
test(`${engine}: S-049.3: what is refused leaves everything as it was, and 500 records go at once`, async (t) => {
  const known = modelOf({ ...strict, mention: [text("label")] }, ["message"]);
  const newer = modelOf({ ...strict, mention: [text("label"), link("task", "task", "cascade")] }, ["message"]);
  const { add, remove, rows } = await deletingFor(t, known, newer);
  const newRelease = "Only a server of the newer release can delete this record.";
  const unknownState = "This record of task is in a state that only a newer release knows.";
  const task = (id: number, ticket: number, status = "st_open") => ({
    ...{ collection: "task", id: idOf(id), values: { ticket: idOf(ticket), status } },
  });
  const point = (collection: string, id: number, name: string, to: number) => ({
    ...{ collection, id: idOf(id), values: { [name]: idOf(to) } },
  });
  const many = (ticket: number, count: number) => [
    ...Array.from({ length: count }, (_, index) => task(1000 * ticket + index, ticket)),
    point("note", 100 + ticket, "about", ticket),
  ];
  const cases: readonly (readonly [string, readonly Given[], code: string, message: string])[] = [
    ["restrict", [point("csat.survey", 11, "ticket", 1)], "data.in_use", "A record of csat.survey points to this one."],
    [
      ...(["restrict below a cascade", [task(12, 2), point("note", 13, "task", 12)]] as const),
      ...(["data.in_use", "A record of note points to this one."] as const),
    ],
    ["a locked task", [task(14, 3, "st_shut")], "data.locked", "This record of task is locked by its state."],
    ["an unknown state", [task(15, 4, "st_newer")], "migration.unknown_state", unknownState],
    [
      ...(["an unknown relation below a task", [task(16, 5), point("mention", 17, "task", 16)]] as const),
      ...(["migration.release_too_old", newRelease] as const),
    ],
    [
      ...(["501", many(6, 499), "data.too_many_records"] as const),
      "One action changes 500 records at most, and one deletion takes 25,000 links away at most.",
    ],
  ];
  const [allowed, message] = [8, idOf(18)];
  const tickets = [...cases.keys(), allowed - 1].map((index) => ({
    ...{ collection: "ticket", id: idOf(index + 1), values: open },
  }));
  await add(acme, [
    ...[...tickets, ...cases.flatMap(([, records]) => records), ...many(allowed, 497)],
    { collection: "message", id: message, values: { ticket: idOf(allowed) } },
  ]);
  const before = await rows(acme);
  for (const [index, [what, , code, expected]] of cases.entries()) {
    await assert.rejects(remove(acme, "ticket", idOf(index + 1)), refusedWith(code, expected), what);
  }
  const onlyAdded = "A record of this collection is only added, never changed.";
  await assert.rejects(remove(acme, "message", message), refusedWith("data.append_only", onlyAdded));
  assert.deepEqual(await rows(acme), before);
  // The ticket, its message and 497 tasks go, and a note loses its link.
  await remove(acme, "ticket", idOf(allowed));
  const after = await rows(acme);
  assert.deepEqual([after["sys_trash"]?.length, after["sys_trash_link"]?.length], [499, 1]);
});

/** In rounds: each goes over all records, and takes those that belong to one of the rounds before. */
function workedOut(records: readonly GraphRecord[], root: string) {
  const above = new Map<string, string | null>([[root, null]]);
  const pointing = (kind: string, { values }: GraphRecord) =>
    Object.entries(values).flatMap(([name, to]) =>
      kinds[name] === kind && to !== null && above.has(to) ? [[name, to]] : [],
    );
  for (let before = 0; before < above.size; ) {
    before = above.size;
    const next = records.filter(({ id }) => !above.has(id)).map((one) => ({ one, by: pointing("cascade", one) }));
    for (const { one, by } of next) {
      // The IDs of all boxes come before those of the items, so they stand in the order of the collections too.
      const [first] = by.map(([, to]) => String(to)).sort();
      if (first !== undefined) {
        above.set(one.id, first);
      }
    }
  }
  const staying = records.filter(({ id }) => !above.has(id));
  const [held] = staying
    .filter((one) => pointing("restrict", one).length > 0)
    .map(({ collection }) => collection)
    .sort();
  return {
    above,
    held,
    lost: staying.flatMap((one) => pointing("unlink", one).map(([name, to]) => [one.id, name, to])),
  };
}

type Rows = Awaited<ReturnType<Awaited<ReturnType<typeof deletingFor>>["rows"]>>;
interface Case extends ReturnType<typeof workedOut> {
  readonly records: readonly GraphRecord[];
}

/** The records, the trash, the links that were emptied and the history, as the case should leave them. */
function expectedOf({ records, above, held, lost }: Case) {
  const isGone = (id: string) => held === undefined && above.has(id);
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
    trash: records.filter(({ id }) => isGone(id)).map(({ id, values }) => [id, 2, above.get(id), values]),
    history: records.flatMap(({ id }) =>
      isGone(id) ? [[id, "delete", 2]] : emptied.some(([one]) => one === id) ? [[id, "update", 2]] : [],
    ),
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
    .map(({ record, version, along_with, values }) => [record, version, along_with, partsOf(Object(values), byField)])
    .toSorted(),
  history: (all["sys_change"] ?? []).map(({ record, kind, version }) => [record, kind, version]).toSorted(),
  links: (all["sys_trash_link"] ?? [])
    .map(({ record, field, target, version }) => [record, field, target, version])
    .toSorted(),
});

test(`${engine}: (S) S-049.3: 50 generated cases end as worked out by hand, each beside others with the same IDs`, async (t) => {
  const { add, set, remove, rows } = await deletingFor(t, graph);
  const cases = Array.from({ length: 50 }, (_, seed) => {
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
  }
  // The cases have some of everything.
  const isOf = (fits: (one: (typeof cases)[number]) => boolean) => assert.ok(cases.filter(fits).length > 1);
  isOf(({ held }) => held !== undefined);
  isOf(({ held, above }) => held === undefined && above.size > 5);
  isOf(({ held, lost }) => held === undefined && lost.length > 1);
});
