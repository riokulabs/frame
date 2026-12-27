// Checks a condition from outside against the model, and gives it with owners and IDs (RFC 21 rules 1 to 11,
// 32, 33 and 36).
import {
  type Checked,
  type CheckedCondition,
  type Condition,
  fold,
  type Item,
  type Kind,
  type Operator,
  type Param,
} from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Model } from "../model.ts";
import { listOf, shownValue } from "../shown.ts";
import {
  type ConditionFault,
  type Entries,
  entriesOf,
  formFault,
  itemsOf,
  limitFaults,
  opposite,
  placeIn,
  type Quantifier,
  shapeOf,
} from "./limits.ts";
import {
  type AnyCollection,
  type Compared,
  type ComparedType,
  collectionIn,
  comparedIn,
  formOf,
  type KnownParams,
  operatorsOf,
  readItem,
} from "./operators.ts";
import { type Relation, relationsOf, shortNameFor } from "./relations.ts";

export interface ConditionOptions {
  readonly kind: Kind;
  /** What `{ param }` can stand for, in the kind `access`. */
  readonly params?: KnownParams;
  /** The question is about another collection, and this one only comes along. Then no fault names what it has (rule 10). */
  readonly isRelated?: boolean;
}
export type ConditionRead =
  | { readonly ok: true; readonly condition: Condition; readonly checked: Checked }
  | { readonly ok: false; readonly faults: readonly ConditionFault[]; readonly more: boolean };

const mostFaults = 20;
/** The value for one of these always stands in the condition itself (rules 7 and 36). */
const withoutParam: readonly ComparedType[] = ["state", "enum", "currency"];
/** For a condition that names fields, relations and states. Whoever answers strangers checks their rights before. */
export const readCondition = (
  model: Model,
  collection: Ref,
  input: unknown,
  options: ConditionOptions,
): ConditionRead => new Reading(model, options, false).read(collection, input);

/** For one that `readCondition` gave before, with owners and IDs. The model may have changed since. */
export const readStored = (model: Model, collection: Ref, input: unknown, options: ConditionOptions): ConditionRead =>
  new Reading(model, options, true).read(collection, input);

/** Where a condition stands. */
interface Around {
  readonly collection: AnyCollection;
  /** How many relations lead here, from the collection that is asked. */
  readonly nested: number;
}
/** The same condition twice: to be stored, and with what `plainOf` needs. */
interface Both {
  readonly condition: Condition;
  readonly checked: CheckedCondition;
}

class Reading {
  readonly #model: Model;
  readonly #options: ConditionOptions;
  readonly #isStored: boolean;
  /** Its author writes the JSON itself. An access rule is written as a function, where other words help. */
  readonly #isFilter: boolean;
  readonly #faults: ConditionFault[] = [];

  constructor(model: Model, options: ConditionOptions, isStored: boolean) {
    this.#model = model;
    this.#options = options;
    this.#isStored = isStored;
    this.#isFilter = options.kind === "filter";
  }

  read(ref: Ref, input: unknown): ConditionRead {
    this.#faults.push(...limitFaults(input, this.#options.kind));
    const around = { collection: collectionIn(this.#model, ref), nested: this.#options.isRelated ? 1 : 0 };
    // One that is too large is not read, so that nobody waits for it.
    const both = this.#faults.length > 0 ? undefined : this.#condition(input, "", around);
    if (both === undefined || this.#faults.length > 0) {
      return { ok: false, faults: this.#faults.slice(0, mostFaults), more: this.#faults.length > mostFaults };
    }
    return { ok: true, condition: both.condition, checked: { kind: this.#options.kind, condition: both.checked } };
  }

  #refuse(place: string, message: string): undefined {
    this.#faults.push(place === "" ? { message } : { field: place, message });
  }

  /** Nothing if it is refused. */
  #condition(input: unknown, place: string, around: Around): Both | undefined {
    const shape = shapeOf(input);
    if (shape === undefined) {
      return this.#refuse(place, formFault(input));
    }
    switch (shape.form) {
      case "and":
      case "or":
        return this.#list(shape.form, shape.inside, placeIn(place, shape.form), around);
      case "not": {
        const both = this.#condition(shape.inside, placeIn(place, "not"), around);
        return both && { condition: { not: both.condition }, checked: { not: both.checked } };
      }
      case "comparison":
        return this.#comparison(shape.given, place, around);
      default:
        return this.#relation(shape.relation, shape.form, shape.inside, place, around);
    }
  }

  #list(word: "and" | "or", given: unknown, place: string, around: Around): Both | undefined {
    const items = itemsOf(given);
    if (items === undefined) {
      return this.#refuse(place, "Expected: a list of conditions.");
    }
    const all = items.flatMap((item, at) => this.#condition(item, `${place}[${at}]`, around) ?? []);
    const [conditions, checked] = [all.map((both) => both.condition), all.map((both) => both.checked)];
    return word === "and"
      ? { condition: { and: conditions }, checked: { and: checked } }
      : { condition: { or: conditions }, checked: { or: checked } };
  }

  /** What has this name, or is stored like this. */
  #find<T extends { readonly name: string; readonly part: object }>(all: readonly T[], given: unknown): T | undefined {
    return all.find(({ name, part }) => (this.#isStored ? isSame(part, given) : name === given));
  }

  /** Names stand only in a fault about the collection that is asked. */
  #fieldFault(all: readonly Compared[], given: unknown, { collection, nested }: Around): string {
    if (nested > 0) {
      return "Expected: a field of the related collection.";
    }
    const own = this.#isFilter && typeof given === "string" ? ownRelations(this.#model, collection) : [];
    const behind = own.find(({ name }) => String(given).startsWith(`${name}.`));
    return behind === undefined
      ? `Expected: one of these: ${listOf(namesOf(all))}.`
      : "Expected: a field of this collection. For a related record, write " +
          `{ "relation": ${shownValue(behind.name)}, "some": \u2026 }.`;
  }

  /** A filter can come from a stranger. So the names of other collections that lead here are not told. */
  #relationFault(all: readonly Relation[], { collection, nested }: Around): string {
    if (nested > 0) {
      return "Expected: a relation of the related collection.";
    }
    const listed = this.#isFilter ? ownRelations(this.#model, collection) : all;
    const other = "has the plural of that collection as its name, or the one that the relation gives it.";
    if (listed.length > 0) {
      const more = this.#isFilter ? ` One that leads here from another collection ${other}` : "";
      return `Expected: one of these: ${listOf(namesOf(listed))}.${more}`;
    }
    return this.#isFilter
      ? `Expected: a relation. This collection has none of its own, and one that leads here from another ${other}`
      : "Expected: none, because there is none here.";
  }

  #relation(given: unknown, quantifier: Quantifier, inside: unknown, place: string, around: Around): Both | undefined {
    const all = relationsOf(this.#model, around.collection);
    const relation = this.#find(all, given);
    if (relation === undefined) {
      const short = this.#isStored ? undefined : shortNameFor(all, given);
      return this.#refuse(placeIn(place, "relation"), short ?? this.#relationFault(all, around));
    }
    const { part, collection, isSingle, links } = relation;
    if (isSingle && quantifier !== "some") {
      const why = "because it leads to at most one record";
      return this.#refuse(placeIn(place, quantifier), `Expected: "some", ${why}.`);
    }
    const there = { ...around, collection: collectionIn(this.#model, collection), nested: around.nested + 1 };
    const both = this.#condition(inside, placeIn(place, quantifier), there);
    return (
      both && {
        condition: { relation: part, [quantifier]: both.condition } as Condition,
        checked: {
          ...{ relation: part, collection, ...(links && { several: true }) },
          [quantifier]: both.checked,
        } as CheckedCondition,
      }
    );
  }

  /** `fee.currency` is the currency of `fee`, and could be a field "currency" of the plugin "fee" (rule 36). */
  #hasOneMeaning({ name }: Compared, place: string, { collection, nested }: Around): boolean {
    const same = this.#isStored ? [] : comparedIn(collection).filter((one) => one.name === name);
    if (same.length > 1) {
      const [one, other] = same.map(({ meaning }) => meaning);
      const both = ` ${shownValue(name)} is ${one}, and also ${other}. One of the two needs another name.`;
      this.#refuse(place, `Expected: a name with one meaning.${nested > 0 ? "" : both}`);
    }
    return same.length < 2;
  }

  #comparison(given: Entries, place: string, around: Around): Both | undefined {
    const all = comparedIn(around.collection);
    const compared = this.#find(all, given.get("field"));
    if (compared === undefined) {
      return this.#refuse(placeIn(place, "field"), this.#fieldFault(all, given.get("field"), around));
    }
    if (!this.#hasOneMeaning(compared, placeIn(place, "field"), around)) {
      return undefined;
    }
    const operators = operatorsOf(compared, this.#options.kind);
    const op = operators.find((one) => one === given.get("op"));
    if (op === undefined) {
      if (compared.several) {
        const instead = this.#isFilter
          ? `{ "relation": \u2026, "some": { "field": "id", "op": "eq", "value": \u2026 } }`
          : "`some`, `every` or `none`, with a condition about each";
        const message = `Expected: "isEmpty". Several records can stand here. To ask about them, write ${instead}.`;
        return this.#refuse(placeIn(place, "op"), message);
      }
      const hint = this.#isFilter ? ` ${opposite}` : "";
      return this.#refuse(placeIn(place, "op"), `Expected: one of these: ${listOf(operators)}.${hint}`);
    }
    const { part: field, target, several } = compared;
    const more = {
      form: formOf(compared),
      ...(target === undefined ? {} : { collection: target }),
      ...(several && { several }),
      ...(compared.type === "money" ? { isAmount: true as const } : {}),
    };
    if (op === "isEmpty") {
      return { condition: { field, op }, checked: { field, op, ...more } };
    }
    const value = this.#value(compared, op, given.get("value"), {
      place: placeIn(place, "value"),
      nested: around.nested,
    });
    return value === undefined
      ? undefined
      : { condition: { field, op, value }, checked: { field, op, value, ...more } };
  }

  #value(
    compared: Compared,
    op: Operator,
    given: unknown,
    { place, nested }: { readonly place: string; readonly nested: number },
  ): Item | readonly Item[] | Param | undefined {
    const entries = entriesOf(given);
    const isParam = entries?.size === 1 && entries.has("param");
    if (isParam && this.#options.kind === "access" && !withoutParam.includes(compared.type)) {
      return this.#param(compared, op === "in", entries.get("param"), place);
    }
    const reader = { isStored: this.#isStored, givesNames: nested === 0 };
    const itemAt = (item: unknown, at: string) => {
      const outcome = readItem(compared, item, reader);
      return "item" in outcome ? outcome.item : this.#refuse(at, outcome.expected);
    };
    if (op !== "in") {
      const item = itemAt(given, place);
      // It would stand in every text (RFC 28 rule 20).
      const isAnywhere = (op === "icontains" || op === "istartsWith") && fold(`${item}`) === "";
      return isAnywhere ? this.#refuse(place, "Expected: a text with more than accents.") : item;
    }
    const items = itemsOf(given);
    if (items === undefined) {
      return this.#refuse(place, "Expected: a list of values.");
    }
    return items.flatMap((item, at) => itemAt(item, `${place}[${at}]`) ?? []);
  }

  /** Which params there are is not said: they come from the caller, and not from the collection that is asked. */
  #param({ type }: Compared, isList: boolean, name: unknown, place: string): Param | undefined {
    const { params = {} } = this.#options;
    const known = typeof name === "string" && Object.hasOwn(params, name) ? params[name] : undefined;
    const has = known?.type === "relation" ? "id" : known?.type;
    return typeof name === "string" && has === type && known?.list === isList
      ? { param: name }
      : this.#refuse(place, `Expected: a param of the type "${type}" that is ${isList ? "a list" : "one value"}.`);
  }
}

const ownRelations = (model: Model, collection: AnyCollection) =>
  relationsOf(model, collection).filter(({ part }) => "to" in part);
const namesOf = (all: readonly { readonly name: string }[]) => all.map(({ name }) => name);

/** Whether both have the same entries, down to their texts. */
function isSame(part: unknown, given: unknown): boolean {
  if (typeof part !== "object") {
    return part === given;
  }
  const [entries, others] = [entriesOf(part), entriesOf(given)];
  return (
    entries?.size === others?.size && [...(entries ?? [])].every(([key, value]) => isSame(value, others?.get(key)))
  );
}
