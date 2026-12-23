// Checks a condition from outside against the model, and gives it with owners and IDs (RFC 21 rules 1 to 11,
// 32, 33 and 36).
import type { Checked, CheckedCondition, Condition, Item, Kind, Operator, Param } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Model } from "../model.ts";
import { listOf, shownValue } from "../shown.ts";
import {
  type ConditionFault,
  type Entries,
  entriesOf,
  itemsOf,
  limitFaults,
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
  relationsOf,
} from "./operators.ts";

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
const forms =
  'Expected: an object with only "and", "or" or "not", with "field", "op" and "value" (no "value" for "isEmpty"), ' +
  'or with "relation" and one of "some", "every" and "none".';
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
  readonly #faults: ConditionFault[] = [];

  constructor(model: Model, options: ConditionOptions, isStored: boolean) {
    this.#model = model;
    this.#options = options;
    this.#isStored = isStored;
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
      return this.#refuse(place, forms);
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

  /** What has this name, or is stored like this. Its names stand only in a fault about the collection that is asked. */
  #find<T extends { readonly name: string; readonly part: object }>(
    all: readonly T[],
    given: unknown,
    place: string,
    { nested, what }: { readonly nested: number; readonly what: string },
  ): T | undefined {
    const found = all.find(({ name, part }) => (this.#isStored ? isSame(part, given) : name === given));
    const there = all.length === 0 ? "none, because there is none here" : `one of these: ${listOf(namesOf(all))}`;
    return found ?? this.#refuse(place, `Expected: ${nested > 0 ? `a ${what} of the related collection` : there}.`);
  }

  #relation(given: unknown, quantifier: Quantifier, inside: unknown, place: string, around: Around): Both | undefined {
    const what = { nested: around.nested, what: "relation" };
    const relation = this.#find(relationsOf(this.#model, around.collection), given, placeIn(place, "relation"), what);
    if (relation === undefined) {
      return undefined;
    }
    const { part, collection, isSingle } = relation;
    if (isSingle && quantifier !== "some") {
      const why = "because it leads to at most one record";
      return this.#refuse(placeIn(place, quantifier), `Expected: "some", ${why}.`);
    }
    const there = { ...around, collection: collectionIn(this.#model, collection), nested: around.nested + 1 };
    const both = this.#condition(inside, placeIn(place, quantifier), there);
    return (
      both && {
        condition: { relation: part, [quantifier]: both.condition } as Condition,
        checked: { relation: part, collection, [quantifier]: both.checked } as CheckedCondition,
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

  #comparison(given: Entries, place: string, { collection, nested }: Around): Both | undefined {
    const what = { nested, what: "field" };
    const compared = this.#find(comparedIn(collection), given.get("field"), placeIn(place, "field"), what);
    if (compared === undefined || !this.#hasOneMeaning(compared, placeIn(place, "field"), { collection, nested })) {
      return undefined;
    }
    const operators = operatorsOf(compared);
    const op = operators.find((one) => one === given.get("op"));
    if (op === undefined) {
      return this.#refuse(placeIn(place, "op"), `Expected: one of these: ${listOf(operators)}.`);
    }
    const { part: field, target } = compared;
    const more = {
      form: formOf(compared),
      ...(target === undefined ? {} : { collection: target }),
      ...(compared.type === "money" ? { isAmount: true as const } : {}),
    };
    if (op === "isEmpty") {
      return { condition: { field, op }, checked: { field, op, ...more } };
    }
    const value = this.#value(compared, op, given.get("value"), { place: placeIn(place, "value"), nested });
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
      return itemAt(given, place);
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
