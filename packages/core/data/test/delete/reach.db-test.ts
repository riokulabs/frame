// What a deletion takes along, what holds it back and what only loses its link (RFC 25 rules 1 to 6, 8, 17, 18 and 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/error.ts";
import { acme, anaId, birch, idOf } from "../save/support/desk.ts";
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

test(`${engine}: S-049.3: records in a circle go if one of its links may be empty`, async (t) => {
  const pair = (required: boolean) =>
    modelOf({ left: [link("right", "right", "cascade", required)], right: [link("left", "left", "cascade")] });
  const [left, right] = [idOf(1), idOf(2)];
  const own = await deletingFor(t, pair(false));
  await own.add(acme, [
    { collection: "left", id: left },
    { collection: "right", id: right, values: { left } },
  ]);
  await own.set(acme, { collection: "left", id: left, values: { right } });
  await own.remove(acme, "left", left);
  const all = await own.rows(acme);
  assert.deepEqual([all["left"], all["right"], all["sys_trash_link"]], [undefined, undefined, undefined]);
  assert.deepEqual(
    all["sys_trash"]?.map(({ record, values }) => [record, ...linksIn(values)]),
    [
      [left, right],
      [right, left],
    ],
  );
  assert.deepEqual(
    all["sys_change"]?.map(({ record, kind }) => [record, kind]),
    [
      [left, "delete"],
      [right, "delete"],
    ],
  );

  // Both were made required once the records were there.
  const strict = modelOf({
    ...{ left: [link("right", "right", "cascade", true)], right: [link("left", "left", "cascade", true)] },
    knot: [link("self", "knot", "cascade", true)],
  });
  const loose = modelOf({
    ...{ left: [link("right", "right", "cascade")], right: [link("left", "left", "cascade")] },
    knot: [link("self", "knot", "cascade")],
  });
  const { add, set, remove, rows } = await deletingFor(t, strict, loose);
  const knot = idOf(3);
  await add(acme, [
    ...[
      { collection: "left", id: left },
      { collection: "knot", id: knot },
    ],
    { collection: "right", id: right, values: { left } },
  ]);
  await set(acme, { collection: "left", id: left, values: { right } });
  await set(acme, { collection: "knot", id: knot, values: { self: knot } });
  const before = await rows(acme);
  const another = "needs another one that needs it too. Let one of them point to another record first.";
  // MariaDB lets no record go that points to itself, and this link cannot be emptied first.
  const itself = "A record of knot needs itself. Let it point to another record first.";
  const cases = [
    ["left", left, `A record of left ${another}`],
    ["right", right, `A record of left ${another}`],
    ["knot", knot, itself],
  ] as const;
  for (const [collection, id, message] of cases) {
    await assert.rejects(remove(acme, collection, id), refusedWith("data.in_use", message));
  }
  assert.deepEqual(await rows(acme), before);
});

const linksIn = (values: unknown) =>
  Object.entries(Object(values))
    .filter(([name]) => name.startsWith("app."))
    .map(([, value]) => value);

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
    ["501", many(6, 499), "data.too_many_records", "One action changes 500 records at most."],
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

test(`${engine}: S-049.3: how much it asks depends on the rounds, and not on how many records there are`, async (t) => {
  const model = modelOf({
    ...{ ticket: [text("title")], task: [link("ticket", "ticket", "cascade", true)] },
    ...{ step: [link("task", "task", "cascade", true)], note: [link("about", "task", "unlink")] },
  });
  const step = model.collections.find(({ name }) => name === "step");
  const withExtra = model.collections.map((one) =>
    one === step ? { ...one, fields: [...one.fields, text("extra")] } : one,
  );
  const { add, remove, rows, statements } = await deletingFor(t, model, { ...model, collections: withExtra });
  const tree = (first: number, tasks: number, steps: number, notes: number) => {
    const below = (collection: string, name: string, from: number, count: number, more: object = {}) =>
      Array.from({ length: count }, (_, index) => ({
        ...{
          collection,
          id: idOf(first + from + index),
          values: { [name]: idOf(first + 1 + (index % tasks)), ...more },
        },
      }));
    return [
      { collection: "ticket", id: idOf(first) },
      ...below("task", "ticket", 1, tasks).map((one) => ({ ...one, values: { ticket: idOf(first) } })),
      ...[...below("step", "task", 200, steps, { extra: "s3cret" }), ...below("note", "about", 600, notes)],
    ];
  };
  await add(acme, [...tree(1000, 1, 1, 1), ...tree(2000, 99, 300, 100)]);
  await remove(acme, "ticket", idOf(1000));
  const small = statements();
  const deletion = await remove(acme, "ticket", idOf(2000));
  assert.equal(statements(), small);
  assert.ok(small > 10 && small < 40, String(small));
  const all = await rows(acme);
  const trash = (all["sys_trash"] ?? []).filter((row) => row["deletion"] === deletion);
  assert.deepEqual([trash.length, all["sys_trash_link"]?.length, all["note"]?.length], [400, 101, 101]);
  // A column that only a newer release knows goes along.
  const steps = trash.filter(({ collection }) => collection === "app.col_step");
  assert.deepEqual(
    [steps.length, new Set(steps.map(({ columns }) => JSON.stringify(columns)))],
    [300, new Set(['{"extra":"s3cret"}'])],
  );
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
  }
  // The cases have some of everything.
  const isOf = (fits: (one: (typeof cases)[number]) => boolean) => assert.ok(cases.filter(fits).length > 2);
  isOf(({ held }) => held !== undefined);
  isOf(({ held, above }) => held === undefined && above.size > 5);
  isOf(({ held, lost }) => held === undefined && lost.length > 1);
});
