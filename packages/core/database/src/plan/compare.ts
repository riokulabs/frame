// Every difference between two models as a change (RFC 18 rules 10 to 13, 17, 18, 20 and 21, RFC 49 rules 22 to
// 25). No database is asked.
import { isDeepStrictEqual } from "node:util";
import { type Json, safeValue } from "@unpublished/contracts";
import type { Collection, Field, HiddenField, IndexPart, Model, Ref, State } from "@unpublished/schema";
import { compareLists } from "./compare-lists.ts";
import * as work from "./cost.ts";
import { changesOfTakes, refusedRemovalOfTaking } from "./given-out.ts";
import { type Before, fieldsBefore, inOrder, isFromPlugin, type Stored, withoutAdded } from "./hidden-fields.ts";
import { refusal, refusedRemoval, refusedSetting, type UnsupportedChange } from "./refusals.ts";

export type { Stored } from "./hidden-fields.ts";
export type { UnsupportedChange } from "./refusals.ts";

export type ChangeKind = "add" | "rename" | "remove" | "require" | "default" | "limit" | "rule" | "hide" | "show";

export interface ChangeRef {
  readonly collection: Ref;
  readonly field?: Ref;
  readonly part?: string; // a state, an option, an entry of `takes`, the columns of an index, or the key of a rule such as "onDelete"
  readonly change: ChangeKind;
}

/** What is added has in `to` its `value`, and in a list also the place `at` which it stands there. */
export interface Change extends ChangeRef, work.Work {
  readonly from?: Json;
  readonly to?: Json;
  readonly loss: boolean;
  readonly confirmed?: true;
  readonly fill?: Json;
}

/** Without a hidden field, `hiddenFields` is absent. */
export type Comparison =
  | {
      readonly ok: true;
      readonly changes: readonly Change[];
      readonly hidden: readonly Collection[];
      readonly hiddenFields?: readonly HiddenField[];
    }
  | { readonly ok: false; readonly problems: readonly UnsupportedChange[] };

type Found = Change | UnsupportedChange;
type Spot = Omit<ChangeRef, "change">;
const isRefused = (one: Found): one is UnsupportedChange => "code" in one;
const isChange = (one: Found): one is Change => !isRefused(one);

/**
 * `enabled` has the keys of the enabled plugins. `hash` and `pointedAtBy` are no changes of their own: both follow from
 * the rest of the model.
 */
export function compareModels(before: Stored, model: Model, enabled: ReadonlySet<string>): Comparison {
  const isDisabled = ({ owner }: Ref) => owner !== "app" && !enabled.has(owner);
  const stored = new Map(fieldsBefore(before, isDisabled).map((one) => [refText(one.stored), one]));
  const wasHidden = new Set(before.hidden.map(refText));
  const next = new Set(model.collections.map(refText));
  const gone = [...stored.values()].filter((one) => !next.has(refText(one.stored))).sort(byName);
  const removed = gone.filter((one) => !isDisabled(one.stored));
  const left = gone
    .filter((one) => isDisabled(one.stored))
    .map((one) => ({ one, after: withoutAdded(one.collection), isNew: !wasHidden.has(refText(one.stored)) }));

  const found = [
    ...model.collections.flatMap((after) => {
      const old = stored.get(refText(after));
      if (old === undefined) {
        return [
          change({ collection: refOf(after) }, "add", work.newCollection, { to: { value: withoutPointers(after) } }),
        ];
      }
      const shown = change({ collection: refOf(after) }, "show", work.switched(after, true));
      return [
        ...(wasHidden.has(refText(after)) ? [shown] : []),
        ...changesWithin(old, after),
        ...changesOfTakes(old, after, wasHidden.has(refText(after))).map((one) =>
          "code" in one ? one : change({ collection: refOf(after), part: one.part }, one.change, one.work, one),
        ),
      ];
    }),
    ...removed.map((one) =>
      one.stored.takes === undefined ? removedCollection(one) : refusedRemovalOfTaking(one.stored),
    ),
    ...left.flatMap(({ one, after, isNew }) => [
      ...(isNew ? [change({ collection: refOf(after) }, "hide", work.switched(after, false))] : []),
      ...changesWithin(one, after),
    ]),
  ];
  const problems = found.filter(isRefused);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const hiddenFields = inOrder(
    [...stored.values()].filter((one) => !removed.includes(one)).flatMap((one) => one.hidden),
  );
  return {
    ...{ ok: true, changes: found.filter(isChange), hidden: left.map(({ after }) => after) },
    ...(hiddenFields.length === 0 ? {} : { hiddenFields }),
  };
}

/** A field that comes back is shown first, and then compared with what it is now (RFC 49 rule 24). */
function changesWithin({ collection, shown, hiding }: Before, after: Collection): Found[] {
  const at = (field: Field) => ({ collection: refOf(after), field: refOf(field) });
  return [
    ...shown.map((field) => change(at(field), "show", work.switchedField(field, true))),
    ...changesOfCollection(collection, after),
    ...hiding.map((field) => change(at(field), "hide", work.switchedField(field, false))),
  ];
}

const refOf = ({ owner, id }: Ref): Ref => ({ owner, id });
const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
const byName = ({ stored: a }: Before, { stored: b }: Before) => (a.name < b.name ? -1 : 1);

/** As a file holds it, so that a plan and the same plan read again are equal. */
const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value));

function change(
  spot: Spot,
  kind: ChangeKind,
  { runs, cost }: work.Work,
  { from, to, fill, loss = false }: { from?: unknown; to?: unknown; fill?: unknown; loss?: boolean } = {},
): Change {
  return {
    ...spot,
    change: kind,
    ...(from === undefined ? {} : { from: plain(from) }),
    ...(to === undefined ? {} : { to: plain(to) }),
    ...{ runs, cost, loss },
    ...(fill === undefined ? {} : { fill: plain(fill) }),
  };
}

const removed = (spot: Spot, from: unknown) => change(spot, "remove", work.removal, { from, loss: true });
/** What disabled plugins left in it goes with it, so the change names that too (RFC 49 rule 25). */
const removedCollection = ({ stored, left }: Before) =>
  removed(
    { collection: refOf(stored) },
    { ...withoutPointers(stored), ...(left.length === 0 ? {} : { hiddenFields: left }) },
  );
const withoutPointers = ({ pointedAtBy: _, ...others }: Collection) => others;

const moved = (spot: Spot, part: string, from: readonly unknown[], to: readonly unknown[]) =>
  change({ ...spot, part }, "rule", work.nothing, { from, to });

/** The keys whose values differ, sorted: a file has another order than the model. An absent value differs from others. */
function differingKeys(before: object, after: object): string[] {
  const [old, next] = [plain(before), plain(after)] as [Record<string, Json>, Record<string, Json>];
  return [...new Set([...Object.keys(next), ...Object.keys(old)])]
    .filter((key) => !isDeepStrictEqual(old[key], next[key]))
    .sort();
}

const valueAt = (holder: object, key: string): unknown => (holder as Record<string, unknown>)[key];

function changesOfCollection(before: Collection, after: Collection): Found[] {
  const spot = { collection: refOf(after) };
  const fields = compareLists(before.fields, after.fields, refText);
  const textOf = (parts: readonly IndexPart[]) => indexText(after, parts);
  const indexes = compareLists(before.indexes, after.indexes, textOf);
  const settings = differingKeys(before, after)
    .filter((key) => !["fields", "indexes", "pointedAtBy", "takes"].includes(key))
    .map((key): Found => {
      const values = { from: valueAt(before, key), to: valueAt(after, key) };
      if (key === "name") {
        return change(spot, "rename", work.nothing, values);
      }
      return ["plural", "extendable", "title"].includes(key)
        ? change({ ...spot, part: key }, "rule", work.nothing, values)
        : refusedSetting(after.name, key, values.from, values.to);
    });
  return [
    ...settings,
    ...fields.added.flatMap((added) => newField(after, added)),
    ...fields.kept.flatMap(([old, field]) => changesOfField(after, old, field)),
    ...(fields.isMoved ? [moved(spot, "fields", before.fields.map(refOf), after.fields.map(refOf))] : []),
    ...indexes.added.map((to) => change({ ...spot, part: textOf(to.value) }, "add", work.newIndex, { to })),
    ...(indexes.isMoved ? [moved(spot, "indexes", before.indexes.map(textOf), after.indexes.map(textOf))] : []),
    ...indexes.gone.map((from) =>
      change({ ...spot, part: textOf(from) }, "remove", work.removedIndex(from, after), { from }),
    ),
    ...fields.gone.map((field) => removed({ ...spot, field: refOf(field) }, field)),
  ];
}

/** By ID, because a renamed field leaves an index as it was. Two plugins can use the same ID, so theirs has its owner. */
const indexText = (collection: Ref, parts: readonly IndexPart[]) =>
  parts
    .map((part) => {
      if ("system" in part) {
        return part.system;
      }
      const { owner, id } = part.field;
      return isFromPlugin(part.field, collection) ? `${owner}.${id}` : id;
    })
    .join(", ");

/** One that is required or unique is added without that, which is then a change of its own: it is binding only later. */
function newField(collection: Collection, { at, value: field }: { at: number; value: Field }): Found[] {
  if (field.type === "number") {
    return [
      refusal(
        `${collection.name}: fields: ${field.name}`,
        `The field ${field.name} of ${collection.name} is a number, and the collection exists already. ` +
          "Nobody has said in which order the records that are there get their numbers.",
        "Take this field back, or give it another type.",
      ),
    ];
  }
  const spot = { collection: refOf(collection), field: refOf(field) };
  const loose = {
    ...field,
    ...("required" in field ? { required: false } : {}),
    ...("unique" in field ? { unique: false } : {}),
  } as Field;
  const fill = field.type === "state" ? { fill: field.initial.id } : undefined;
  return [
    change(spot, "add", work.newField(field), { to: { at, value: loose } }),
    ...(fill === undefined ? [] : [change(spot, "require", work.required(true, true), { to: true, ...fill })]),
    ...changesOfField(collection, loose, field),
  ];
}

function changesOfField(collection: Collection, before: Field, after: Field): Found[] {
  const keys = differingKeys(before, after);
  // With another type or target, the other settings differ because of it.
  const [reason] = ["type", "target"].filter((key) => keys.includes(key));
  return (reason === undefined ? keys : [reason]).flatMap((key) => changesOfSetting(collection, before, after, key));
}

function changesOfSetting(collection: Collection, before: Field, after: Field, key: string): Found[] {
  const spot = { collection: refOf(collection), field: refOf(after) };
  const place = `${collection.name}: fields: ${after.name}`;
  const [from, to] = [valueAt(before, key), valueAt(after, key)];
  const rule = (at: work.Work, loss = false) => [change({ ...spot, part: key }, "rule", at, { from, to, loss })];
  switch (key) {
    case "name":
      return [change(spot, "rename", work.nothing, { from, to })];
    case "required":
      return [change(spot, "require", work.required(to === true, false), { from, to })];
    case "default":
      return [change(spot, "default", work.changedDefault(after), { from, to })];
    case "unique":
      return [change({ ...spot, part: key }, "limit", work.unique(after, to === true, collection), { from, to })];
    case "min":
      return [change({ ...spot, part: key }, "limit", work.nothing, { from, to })];
    case "max":
      return [change({ ...spot, part: key }, "limit", work.changedMax(before, after), { from, to })];
    case "personal":
      // Without a mark, a field counts as personal (RFC 13 rule 65).
      return rule(work.nothing, to === false);
    case "onDelete":
      return rule(work.nothing, to === "cascade");
    case "initial":
      return rule(work.changedDefault(after)); // It is the default of the column (RFC 17 rule 9).
    case "transitions":
      return rule(work.nothing);
    case "options":
      return changesOfOptions(place, spot, from as string[], to as string[]);
    case "states":
      return changesOfStates(place, spot, from as State[], to as State[]);
    default:
      return [refusedSetting(place, key, from, to)];
  }
}

function changesOfOptions(place: string, spot: Spot, from: string[], to: string[]): Found[] {
  const { added, gone, isMoved } = compareLists(from, to, (option) => option);
  return [
    ...added.map((one) => change({ ...spot, part: one.value }, "add", work.nothing, { to: one })),
    ...(isMoved ? [moved(spot, "options", from, to)] : []),
    ...gone.map((option) => refusedRemoval(`${place}: options`, `The option ${safeValue(option)}`)),
  ];
}

function changesOfStates(place: string, spot: Spot, from: State[], to: State[]): Found[] {
  const { added, kept, gone, isMoved } = compareLists(from, to, ({ id }) => id);
  return [
    ...added.map((one) => change({ ...spot, part: one.value.id }, "add", work.nothing, { to: one })),
    ...kept.flatMap(([{ id, name, ...rules }, { name: nextName, id: _, ...nextRules }]) => {
      const state = { ...spot, part: id };
      return [
        ...(name === nextName ? [] : [change(state, "rename", work.nothing, { from: name, to: nextName })]),
        ...(isDeepStrictEqual(rules, nextRules)
          ? []
          : [change(state, "rule", work.nothing, { from: rules, to: nextRules })]),
      ];
    }),
    ...(isMoved
      ? [
          moved(
            spot,
            "states",
            from.map(({ id }) => id),
            to.map(({ id }) => id),
          ),
        ]
      : []),
    ...gone.map(({ name }) => refusedRemoval(`${place}: states`, `The state ${name}`)),
  ];
}
