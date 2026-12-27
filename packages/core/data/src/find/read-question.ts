// Reads a question from outside, and gives it with owners and IDs in place of names (RFC 27 rules 1 to 10 and 41).
import type { Checked, Part, Way } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import {
  type AnyCollection,
  type ConditionFault,
  collectionIn,
  entriesOf,
  includableIn,
  itemsOf,
  type LinkField,
  type Model,
  placeIn,
} from "@unpublished/schema";
import { expectedField, expectedKey, expectedOrder, expectedRelation, orLeaveOut, placeOf } from "./expected.ts";
import { most, tooLarge, tooMuch, usualLimit } from "./limits.ts";
import { namesIn, refOf, type SortPart, sortPart } from "./names.ts";
import { linkNames } from "./several-links.ts";
import { type Asked, askedNow, readFilter } from "./times.ts";

export interface Included {
  readonly name: string;
  readonly relation: Way;
  /** It leads to at most one record. */
  readonly isSingle: boolean;
  /** It goes through a field with several links, on this side or on the other. */
  readonly links?: LinkField;
  readonly question: ReadQuestion;
}
export interface ReadQuestion {
  readonly collection: Ref;
  readonly where?: Checked;
  /** Each one once. Absent: all that the person may read. */
  readonly select?: readonly Part[];
  readonly include: readonly Included[];
  readonly sort: readonly SortPart[];
  /** Absent only if the list is complete. */
  readonly limit?: number;
  readonly after?: string;
  readonly offset?: number;
  readonly count?: "capped" | "exact";
  readonly strong?: boolean;
}
export type QuestionRead =
  | { readonly ok: true; readonly collection: Ref; readonly question: ReadQuestion }
  | {
      readonly ok: false;
      readonly code: "input.invalid" | "data.query_too_large";
      readonly faults: readonly ConditionFault[];
      readonly more: boolean;
      /** If `from` names one. Whether the person may read it at all is said before any fault (S-050). */
      readonly collection?: Ref;
    };

interface HowToRead {
  /** `select` takes a field with several links. In a list, such a field belongs under `include`, which can have a limit. */
  readonly takesSeveral: boolean;
  /** A list without a limit is not cut. */
  readonly isComplete: boolean;
}

const mostFaults = 20;

const ofOne = ["select", "include"];
const ofSeveral = ["where", ...ofOne, "sort", "limit"];
const ofQuestion = ["from", ...ofSeveral, "after", "offset", "count", "strong"];

/** All faults at once. They name what there is only in the collection that is asked, and never show a value. */
export function readQuestion(
  model: Model,
  input: unknown,
  asked: Asked = askedNow(),
  how: Partial<HowToRead> = {},
): QuestionRead {
  const reading = new Reading(model, asked, { takesSeveral: false, isComplete: false, ...how });
  const given = entriesOf(input);
  if (given === undefined) {
    reading.refuse("", 'Expected: an object with "from", and what to find there.');
    return reading.refusal(undefined);
  }
  const from = given.get("from");
  const collection = [...model.collections, ...model.core].find(({ name }) => name === from);
  if (collection === undefined) {
    reading.refuse("from", "Expected: the name of a collection.");
  }
  const question = reading.question(given, { collection, place: "", level: 0, allowed: ofQuestion });
  reading.faults.push(...(collection && question ? tooMuch(collection, question) : []));
  return question === undefined || reading.faults.length > 0
    ? reading.refusal(collection && refOf(collection))
    : { ok: true, collection: question.collection, question };
}

/** Where a question stands. */
interface Around {
  /** Nothing if `from` names none: then only what does not depend on it is checked. */
  readonly collection: AnyCollection | undefined;
  readonly place: string;
  /** How many relations lead here. */
  readonly level: number;
  readonly allowed: readonly string[];
}
type Given = NonNullable<ReturnType<typeof entriesOf>>;

/** One more than are named, so that the answer says there are more. Nobody waits for a very long list. */
const mostRefused = mostFaults + 1;

class Reading {
  readonly #model: Model;
  readonly #asked: Asked;
  readonly #how: HowToRead;
  readonly faults: ConditionFault[] = [];
  /** Whether a condition has faults that it does not name. */
  #hasMore = false;

  constructor(model: Model, asked: Asked, how: HowToRead) {
    this.#model = model;
    this.#asked = asked;
    this.#how = how;
  }

  refuse(place: string, message: string): undefined {
    this.faults.push(place === "" ? { message } : { field: place, message });
  }

  #tooLarge(...about: Parameters<typeof tooLarge>): void {
    this.faults.push(tooLarge(...about));
  }

  refusal(collection: Ref | undefined): QuestionRead {
    // A wrong form comes before what is only too large (S-050).
    const isTooLarge = this.faults.every(({ limit }) => limit !== undefined);
    return {
      ok: false,
      code: isTooLarge ? "data.query_too_large" : "input.invalid",
      faults: this.faults.slice(0, mostFaults),
      more: this.#hasMore || this.faults.length > mostFaults,
      ...(collection === undefined ? {} : { collection }),
    };
  }

  /** Nothing without a collection. Otherwise it counts only if there is no fault. */
  question(given: Given, around: Around): ReadQuestion | undefined {
    const { collection, place, allowed } = around;
    const unknown = [...given.keys()].filter((key) => !allowed.includes(key));
    for (const key of unknown.slice(0, mostRefused)) {
      this.refuse(placeOf(place, key), expectedKey(allowed));
    }
    const usable = new Map([...given].filter(([key]) => allowed.includes(key)));
    const where = this.#where(usable.get("where"), around);
    const select = this.#select(usable.get("select"), around);
    const include = this.#include(usable.get("include"), around);
    const sort = this.#sort(usable.get("sort"), around);
    const pages = this.#pages(usable, place);
    return (
      collection && {
        collection: refOf(collection),
        ...(where === undefined ? {} : { where }),
        ...(select === undefined ? {} : { select }),
        ...{ include, sort, ...pages },
      }
    );
  }

  #where(given: unknown, { collection, place, level }: Around): Checked | undefined {
    if (given === undefined || collection === undefined) {
      return undefined;
    }
    const outcome = readFilter(this.#model, collection, given, { isRelated: level > 0, asked: this.#asked });
    if (outcome.ok) {
      return outcome.checked;
    }
    const there = placeIn(place, "where");
    this.faults.push(
      ...outcome.faults.map((fault) => ({
        ...fault,
        message: orLeaveOut(given, fault.message),
        field: fault.field === undefined ? there : placeIn(there, fault.field),
      })),
    );
    this.#hasMore ||= outcome.more;
    return undefined;
  }

  #select(given: unknown, { collection, place, level }: Around): Part[] | undefined {
    if (given === undefined) {
      return undefined;
    }
    const there = placeIn(place, "select");
    const names = itemsOf(given);
    if (names === undefined) {
      return this.refuse(there, orLeaveOut(given, "Expected: a list with names of fields."));
    }
    if (collection === undefined) {
      return undefined;
    }
    const parts = namesIn(collection);
    const wrong = names.flatMap((name, at) => (typeof name === "string" && parts.has(name) ? [] : [at]));
    for (const at of wrong.slice(0, mostRefused)) {
      this.refuse(`${there}[${at}]`, expectedField(collection, level > 0));
    }
    const listed = this.#how.takesSeveral && level === 0 ? [] : linkNames(collection);
    for (const [at, name] of names.entries()) {
      if (listed.includes(name as string)) {
        this.refuse(`${there}[${at}]`, 'It holds several links. Name it under "include", which has a limit.');
      }
    }
    return [...new Set(names)].flatMap((name) => parts.get(name as string)?.part ?? []);
  }

  #include(given: unknown, { collection, place, level }: Around): Included[] {
    if (given === undefined) {
      return [];
    }
    const there = placeIn(place, "include");
    if (level === most.levels) {
      // It is not read, so that no depth can hurt.
      this.#tooLarge(there, " levels of related records", { most: most.levels, found: level + 1 });
      return [];
    }
    const entries = entriesOf(given);
    if (entries === undefined) {
      this.refuse(there, orLeaveOut(given, "Expected: an object with a question for each relation."));
      return [];
    }
    if (collection === undefined) {
      return [];
    }
    const relations = new Map(includableIn(this.#model, collection).map((one) => [one.name, one]));
    const unknown = [...entries.keys()].filter((name) => !relations.has(name));
    const unnamed = new Set(unknown.slice(mostRefused));
    const read = [...entries].filter(([name]) => !unnamed.has(name));
    return read.flatMap(([name, inside]) => {
      const [at, relation] = [placeOf(there, name), relations.get(name)];
      if (relation === undefined) {
        return this.refuse(at, expectedRelation(this.#model, collection, name, level > 0)) ?? [];
      }
      const inner = entriesOf(inside);
      if (inner === undefined) {
        return this.refuse(at, "Expected: an object. An empty one brings all fields.") ?? [];
      }
      const { isSingle, part, links } = relation;
      const question = this.question(inner, {
        ...{ collection: collectionIn(this.#model, relation.collection), place: at, level: level + 1 },
        allowed: isSingle ? ofOne : ofSeveral,
      });
      return question === undefined ? [] : [{ name, relation: part, isSingle, question, ...(links && { links }) }];
    });
  }

  #sort(given: unknown, { collection, place, level }: Around): SortPart[] {
    if (given === undefined) {
      return [];
    }
    const there = placeIn(place, "sort");
    const names = itemsOf(given);
    if (names === undefined) {
      const list = 'Expected: a list with names of fields, with "-" in front for the opposite direction.';
      this.refuse(there, orLeaveOut(given, list));
      return [];
    }
    if (names.length > most.sort) {
      this.#tooLarge(there, " fields", { most: most.sort, found: names.length });
    }
    if (collection === undefined) {
      return [];
    }
    const parts = new Map<string, SortPart>();
    let refused = 0;
    for (const [at, name] of names.entries()) {
      const part = typeof name === "string" ? sortPart(this.#model, collection, name) : undefined;
      if (part !== undefined && !parts.has(part.name)) {
        parts.set(part.name, part);
        continue;
      }
      this.refuse(
        `${there}[${at}]`,
        part ? "The same field stands before it." : expectedOrder(this.#model, collection, name, level > 0),
      );
      refused += 1;
      if (refused === mostRefused) {
        break;
      }
    }
    return [...parts.values()];
  }

  /** Which part of the list, and what is said about the whole of it. */
  #pages(given: Given, place: string): Pick<ReadQuestion, "limit" | "after" | "offset" | "count" | "strong"> {
    const own = this.#whole(given.get("limit"), 1, placeIn(place, "limit"), ` to ${most.limit}`);
    if (own !== undefined && own > most.limit) {
      this.#tooLarge(placeIn(place, "limit"), "", { most: most.limit, found: own });
    }
    const limit = own ?? (this.#how.isComplete ? undefined : usualLimit);
    const after = this.#one(given.get("after"), isText, "after", "the mark that came with the page before");
    const offset = this.#whole(given.get("offset"), 0, "offset");
    if (given.has("after") && given.has("offset")) {
      this.refuse("offset", 'It cannot stand beside "after".');
    }
    const last = (offset ?? 0) + (limit ?? 0);
    if (offset !== undefined && last > most.records) {
      this.#tooLarge("offset", ' together with "limit"', { most: most.records, found: last });
    }
    const count = this.#one(given.get("count"), isCount, "count", '"capped" or "exact"');
    const strong = this.#one(given.get("strong"), isBoolean, "strong", "true or false");
    return {
      ...(limit === undefined ? {} : { limit }),
      ...(after === undefined ? {} : { after }),
      ...(offset === undefined ? {} : { offset }),
      ...(count === undefined ? {} : { count }),
      ...(strong === undefined ? {} : { strong }),
    };
  }

  #whole(given: unknown, least: number, place: string, upTo = ""): number | undefined {
    const isWhole = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= least;
    return this.#one(given, isWhole, place, `a whole number from ${least}${upTo}`);
  }

  #one<T>(given: unknown, fits: (value: unknown) => value is T, place: string, expected: string): T | undefined {
    return given === undefined || fits(given) ? given : this.refuse(place, orLeaveOut(given, `Expected: ${expected}.`));
  }
}

const isText = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isCount = (value: unknown): value is "capped" | "exact" => value === "capped" || value === "exact";
