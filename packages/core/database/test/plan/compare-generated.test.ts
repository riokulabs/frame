// RFC 18 rule 11, generated: the changes, applied to the first model, give the second.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, IndexPart, Ref, State } from "@unpublished/schema";
import { type Change, compareModels, type Stored } from "../../src/plan/compare.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";

type Loose = Record<string, unknown>;
type Added<T> = { readonly at: number; readonly value: T };
type Random = <T>(items: readonly T[]) => T;

/**
 * The same numbers for the same seed, so that a failure can be repeated (mulberry32). With a simpler generator, whose low
 * bits soon repeat, some models never came up.
 */
function randomFrom(seed: number): Random {
  let state = seed;
  return (items) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[((mixed ^ (mixed >>> 14)) >>> 0) % items.length] as (typeof items)[number];
  };
}
/** Some of them, in any order. */
const someOf = <T>(random: Random, items: readonly T[]): T[] =>
  items
    .map((item) => ({ item, rank: random([1, 2, 3, 4, 5, 6, 7, 8, 9]) }))
    .filter(({ rank }) => rank < 8)
    .toSorted((a, b) => (random([true, false]) ? a.rank - b.rank : 0))
    .map(({ item }) => item);
/** The setting, or nothing. */
const maybe = (random: Random, key: string, values: readonly unknown[]) =>
  random([true, false]) ? { [key]: random(values) } : {};

// What never changes for one ID: the type, the target, and the options and states that both models have.
function fieldOf(random: Random, owner: string, id: string, isNew: boolean): Field {
  const flags = [true, false];
  const base = { owner, id, name: random([id, `${id}B`, `${id}C`]), ...maybe(random, "personal", flags) };
  const usual = { required: random(flags), unique: random(flags) };
  const more = isNew ? ["c", "d"] : [];
  const byId: Record<string, () => object> = {
    fld_text: () => ({ type: "text", required: random(flags), ...maybe(random, "default", ["x", "y"]) }),
    fld_string: () => ({ type: "string", max: random([10, 20]), ...usual, ...maybe(random, "default", ["x"]) }),
    fld_integer: () => ({
      type: "integer",
      ...usual,
      ...maybe(random, "min", [0, 1]),
      ...maybe(random, "max", [8, 9]),
    }),
    fld_money: () => ({
      ...{ type: "money", required: random(flags) },
      ...maybe(random, "default", [
        { amount: "1", currency: "EUR" },
        { currency: "EUR", amount: "2" },
      ]),
    }),
    fld_enum: () => ({ type: "enum", ...usual, options: shuffled(random, ["a", "b", ...more]) }),
    fld_link: () => ({
      ...{ type: "relation", target: { owner: "core", id: "col_member" }, global: false, ...usual },
      onDelete: random(["restrict", "unlink", "cascade"]),
    }),
    fld_state: () => ({
      ...{ type: "state", initial: { owner, id: random(["st_a", "st_b"]) } },
      states: shuffled(random, ["st_a", "st_b", ...(isNew ? ["st_c"] : [])]).map((state) => ({
        ...{ id: state, name: random([state, `${state}2`]), category: random(["new", "done"]) },
        effects: random([[], ["locked"]]),
      })),
      transitions: random([
        [],
        [{ action: "go", from: [{ owner, id: "st_a" }], to: { owner, id: "st_b" }, require: [] }],
      ]),
    }),
  };
  return { ...base, ...byId[id]?.() } as Field;
}
const shuffled = <T>(random: Random, items: readonly T[]): T[] =>
  items
    .map((item) => ({ item, rank: random([1, 2, 3, 4, 5, 6, 7, 8, 9]) }))
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ item }) => item);

const fieldIds = ["fld_text", "fld_string", "fld_integer", "fld_money", "fld_enum", "fld_link", "fld_state"];

function collectionOf(random: Random, owner: string, id: string, isNew: boolean): Collection {
  const fields = someOf(random, fieldIds).map((field) => fieldOf(random, owner, field, isNew));
  const parts: IndexPart[] = [
    ...fields.map(({ id: field }) => ({ field: { owner, id: field } })),
    { system: "createdAt" },
  ];
  const title = fields[0];
  return {
    ...{
      owner,
      id,
      name: `${owner}.${random([id, `${id}_b`])}`,
      plural: random([`${id}s`, `${id}es`]),
      scope: "workspace",
    },
    ...{ mode: "normal", extendable: random([true, false]) },
    ...(title !== undefined && random([true, false]) ? { title: { owner, id: title.id } } : {}),
    ...{ fields, indexes: someOf(random, [parts.slice(0, 2), parts.slice(-1), parts.slice(-2)]).filter(isFirst) },
    pointedAtBy: [],
  } as Collection;
}
const isFirst = (one: unknown, index: number, all: readonly unknown[]) =>
  all.findIndex((other) => JSON.stringify(other) === JSON.stringify(one)) === index;

const byName = (a: Collection, b: Collection) => (a.name < b.name ? -1 : 1);
function collectionsOf(random: Random, enabled: ReadonlySet<string>, isNew: boolean): Collection[] {
  const all = [
    ...someOf(random, ["col_a", "col_b", "col_c"]).map((id) => ["app", id] as const),
    ...[...enabled].flatMap((key) => someOf(random, ["col_x", "col_y"]).map((id) => [key, id] as const)),
  ];
  return all.map(([owner, id]) => collectionOf(random, owner, id, isNew)).toSorted(byName);
}

// ---- The changes, applied by a program of its own. It knows only what a change says.

const same = (a: Ref, b: Ref) => a.owner === b.owner && a.id === b.id;
const partsText = (index: readonly IndexPart[]) =>
  index.map((part) => ("system" in part ? part.system : part.field.id)).join(", ");

function setOrDelete(holder: Loose, key: string, value: unknown) {
  if (value === undefined) {
    delete holder[key];
  } else {
    holder[key] = value;
  }
}
/** First what goes, then what comes, each at its place, then the order. */
function applyToList<T>(list: T[], changes: readonly Change[], orderKey: string, keyOf: (one: T) => string): T[] {
  const gone = new Set(changes.filter(({ change }) => change === "remove").map(({ part }) => part));
  const next = list.filter((one) => !gone.has(keyOf(one)));
  for (const { to } of changes.filter(({ change }) => change === "add")) {
    const { at, value } = to as unknown as Added<T>;
    next.splice(at, 0, value);
  }
  const order = changes.find(({ change, part }) => change === "rule" && part === orderKey)?.to as unknown[] | undefined;
  return order === undefined
    ? next
    : order.map((key) => next.find((one) => keyOf(one) === (typeof key === "string" ? key : (key as Loose).id)) as T);
}
function applyToField(field: Loose, all: readonly Change[]) {
  const isInList = ({ change, part }: Change) => change === "add" || part === "options" || part === "states";
  for (const { change, part, to } of all.filter((one) => !isInList(one))) {
    const state = (field.states as (State & Loose)[] | undefined)?.find(({ id }) => id === part);
    if (state !== undefined) {
      Object.assign(state, change === "rename" ? { name: to } : to);
    } else if (change === "require" && field.type === "state") {
      assert.equal(to, true); // It is always required, and has no such setting.
    } else {
      const key = { rename: "name", require: "required", default: "default" }[change as string] ?? String(part);
      setOrDelete(field, key, to);
    }
  }
  for (const [key, keyOf] of [
    ["options", String],
    ["states", ({ id }: State) => id],
  ] as const) {
    const list = field[key] as unknown[] | undefined;
    if (list !== undefined) {
      field[key] = applyToList(list, all.filter(isInList), key, keyOf as (one: unknown) => string);
    }
  }
}
function applyToCollection(collection: Collection, all: readonly Change[]): Collection {
  const next = structuredClone(collection) as unknown as Loose & { fields: Field[]; indexes: IndexPart[][] };
  const ofFields = all.filter(({ field }) => field !== undefined);
  const whole = ofFields.filter(({ change, part }) => part === undefined && ["add", "remove"].includes(change));
  const own = all.filter(({ field }) => field === undefined);
  const asParts = whole.map((one) => ({ ...one, part: one.field?.id ?? "" }));
  const order = own.filter(({ part }) => part === "fields");
  next.fields = applyToList(next.fields, [...asParts, ...order], "fields", ({ id }) => id);
  for (const field of next.fields) {
    const settings = ofFields.filter(
      (one) => !whole.includes(one) && one.field !== undefined && same(one.field, field),
    );
    applyToField(field as unknown as Loose, settings);
  }
  next.indexes = applyToList(next.indexes, own, "indexes", partsText);
  for (const { change, part, to } of own) {
    if (change === "rename") {
      next.name = to;
    } else if (change === "rule" && part !== "fields" && part !== "indexes") {
      setOrDelete(next, String(part), to);
    }
  }
  return next as unknown as Collection;
}
function apply(before: Stored, changes: readonly Change[]) {
  const shown = [...before.model.collections];
  const hidden = [...before.hidden];
  const move = (from: Collection[], ref: Ref) =>
    from.splice(
      from.findIndex((one) => same(one, ref)),
      1,
    );
  for (const [, ofOne] of Map.groupBy(changes, ({ collection }) => JSON.stringify(collection))) {
    const ref = ofOne[0]?.collection as Ref;
    const kinds = ofOne.filter(({ field, part }) => field === undefined && part === undefined);
    const has = (kind: string) => kinds.find(({ change }) => change === kind);
    const added = has("add")?.to as unknown as { value: Collection } | undefined;
    if (added !== undefined) {
      shown.push({ ...added.value, pointedAtBy: [] });
    } else if (has("remove")) {
      move(shown.some((one) => same(one, ref)) ? shown : hidden, ref);
    } else if (has("hide")) {
      hidden.push(...move(shown, ref));
    } else {
      const [old] = move(has("show") ? hidden : shown, ref);
      shown.push(applyToCollection(old as Collection, ofOne));
    }
  }
  return { collections: shown.toSorted(byName), hidden: hidden.toSorted(byName) };
}

test("rule 11: the changes, applied to the first model, give the second", () => {
  const kinds = new Set<string>();
  for (let seed = 1; seed <= 300; seed++) {
    const random = randomFrom(seed);
    const enabled = () => new Set(someOf(random, ["csat", "sla"]));
    const known = collectionsOf(random, new Set(["csat", "sla"]), false);
    const [first, second] = [enabled(), enabled()];
    const isOn = ({ owner }: Collection) => owner === "app" || first.has(owner);
    const before = { model: modelOf(...known.filter(isOn)), hidden: known.filter((one) => !isOn(one)) };
    const after = modelOf(...collectionsOf(random, second, true));

    const outcome = compareModels(before, after, second);
    assert.ok(outcome.ok, `Seed ${seed}: ${JSON.stringify(outcome)}`);
    const { collections, hidden } = apply(before, outcome.changes);
    assert.deepEqual(collections, after.collections, `Seed ${seed}`);
    assert.deepEqual(hidden, outcome.hidden, `Seed ${seed}`);
    assert.deepEqual(
      compareModels({ model: after, hidden }, after, second),
      { ok: true, changes: [], hidden },
      `Seed ${seed}, planned again`,
    );
    for (const { change } of outcome.changes) {
      kinds.add(change);
    }
  }
  assert.deepEqual([...kinds].toSorted(), [
    ...["add", "default", "hide", "limit", "remove", "rename", "require", "rule", "show"],
  ]);
});
