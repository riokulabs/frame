/// <reference lib="esnext.temporal" />
// Times in a filter that are worked out when it is asked, such as "today" (RFC 27 rules 3 and 4).
import type { Ref } from "@unpublished/contracts";
import {
  type AnyCollection,
  type ConditionFault,
  type ConditionRead,
  checkValue,
  collectionIn,
  comparedIn,
  entriesOf,
  itemsOf,
  type Model,
  placeIn,
  readCondition,
  relationsOf,
} from "@unpublished/schema";

/** When a question is asked, and where: one moment and one zone for the whole of it. */
export interface Asked {
  /** The milliseconds since 1970. */
  readonly now: number;
  /** The one of the workspace. */
  readonly zone: string;
}

/** A workspace has no setting for its zone yet. */
export const askedNow = (): Asked => ({ now: Temporal.Now.instant().epochMilliseconds, zone: "UTC" });

/** `readCondition` for a filter in which a value can be a time that is worked out. */
export function readFilter(
  model: Model,
  collection: Ref,
  input: unknown,
  { isRelated, asked }: { readonly isRelated: boolean; readonly asked: Asked },
): ConditionRead {
  const options = { kind: "filter", isRelated } as const;
  const asGiven = readCondition(model, collection, input, options);
  // It takes no such value, so one that is good has none. One that is too large is not looked into.
  if (asGiven.ok || asGiven.faults.some(({ limit }) => limit !== undefined)) {
    return asGiven;
  }
  const times = new Times(model, asked);
  const outcome = readCondition(
    model,
    collection,
    times.condition(input, "", collectionIn(model, collection)),
    options,
  );
  return times.faults.length === 0
    ? outcome
    : {
        ok: false,
        faults: [...times.faults, ...(outcome.ok ? [] : outcome.faults)],
        more: !outcome.ok && outcome.more,
      };
}

/** A time before or after the moment of the question. Only code can ask for one: what came as JSON is never of this class. */
export class MomentFromNow {
  readonly seconds: number;

  constructor(seconds: number) {
    this.seconds = seconds;
  }
}

type Type = "date" | "datetime";
type Entries = NonNullable<ReturnType<typeof entriesOf>>;

const furthest = 10_000;
const longestZone = 100;
const spans = { day: "days", week: "weeks", month: "months", year: "years" } as const;
const isSpan = (value: unknown): value is keyof typeof spans =>
  typeof value === "string" && Object.hasOwn(spans, value);
const forms = {
  date: 'Expected: a day as text, or { "today": 0 }, with "zone" if needed.',
  datetime:
    'Expected: a time as text, { "now": true }, or { "startOf": "day" } with "week", "month" or "year" as well, and ' +
    'with "add" and "zone" if needed.',
};
/** Stands for a time with a fault, so that the same place is not named twice. */
const anyTime = { date: "2000-01-01", datetime: "2000-01-01T00:00:00Z" };

class Times {
  readonly #model: Model;
  readonly #asked: Asked;
  readonly faults: ConditionFault[] = [];

  constructor(model: Model, asked: Asked) {
    this.#model = model;
    this.#asked = asked;
  }

  #refuse(field: string, message: string): undefined {
    this.faults.push({ field, message });
  }

  /** The same condition with a text for each time. What has another form stays, and `readCondition` refuses it. */
  condition(input: unknown, place: string, collection: AnyCollection): unknown {
    const given = entriesOf(input);
    if (given === undefined) {
      return input;
    }
    const changed = [...given].map(([key, inside]) => {
      const there = placeIn(place, key);
      switch (key) {
        case "and":
        case "or":
          return [key, itemsOf(inside)?.map((one, at) => this.condition(one, `${there}[${at}]`, collection)) ?? inside];
        case "not":
          return [key, this.condition(inside, there, collection)];
        case "some":
        case "every":
        case "none": {
          const relation = relationsOf(this.#model, collection).find(({ name }) => name === given.get("relation"));
          return [
            key,
            relation ? this.condition(inside, there, collectionIn(this.#model, relation.collection)) : inside,
          ];
        }
        case "value":
          return [key, this.#value(given, there, collection)];
        default:
          return [key, inside];
      }
    });
    return Object.fromEntries(changed);
  }

  #value(given: Entries, place: string, collection: AnyCollection): unknown {
    const value = given.get("value");
    const type = comparedIn(collection).find(({ name }) => name === given.get("field"))?.type;
    // A time with its zone is a value of its own, and `readCondition` makes its moment.
    if (type === "zonedDatetime" && !entriesOf(value)?.has("local")) {
      return this.#time("datetime", value, place);
    }
    if (type !== "date" && type !== "datetime") {
      return value;
    }
    return given.get("op") === "in"
      ? (itemsOf(value)?.map((item, at) => this.#time(type, item, `${place}[${at}]`)) ?? value)
      : this.#time(type, value, place);
  }

  #time(type: Type, value: unknown, place: string): unknown {
    if (value instanceof MomentFromNow) {
      const text = textOf(Temporal.Instant.fromEpochMilliseconds(this.#asked.now + value.seconds * 1000));
      return type === "datetime" ? text : dayIn(this.#asked.zone, this.#asked.now + value.seconds * 1000)?.toString();
    }
    const given = entriesOf(value);
    return given === undefined ? value : (this.#worked(type, given, place) ?? anyTime[type]);
  }

  /** Nothing if it is refused. */
  #worked(type: Type, given: Entries, place: string): string | undefined {
    if (type === "datetime" && given.size === 1 && given.get("now") === true) {
      return textOf(Temporal.Instant.fromEpochMilliseconds(this.#asked.now));
    }
    const [allowed, count] = type === "date" ? [["today", "zone"], "today"] : [["startOf", "add", "zone"], "add"];
    const span = type === "date" ? "day" : given.get("startOf");
    if (
      !isSpan(span) ||
      (type === "date" && !given.has("today")) ||
      [...given.keys()].some((key) => !allowed.includes(key))
    ) {
      return this.#refuse(place, forms[type]);
    }
    const add = given.has(count) ? given.get(count) : 0;
    if (!Number.isInteger(add) || Math.abs(Number(add)) > furthest) {
      return this.#refuse(placeIn(place, count), "Expected: a whole number from -10,000 to 10,000.");
    }
    const zone = given.has("zone") ? given.get("zone") : this.#asked.zone;
    const today = dayIn(zone, this.#asked.now);
    if (today === undefined) {
      return this.#refuse(placeIn(place, "zone"), "Expected: the name of a time zone, such as Europe/Berlin.");
    }
    const day = firstOf(span, today).add({ [spans[span]]: Number(add) });
    // It begins at midnight, or at the first time that it has when the clock changes.
    const text = type === "date" ? day.toString() : textOf(day.toZonedDateTime(String(zone)).toInstant());
    return checkValue({ type }, text).ok ? text : this.#refuse(place, "Expected: a time from the year 1000 to 9999.");
  }
}

const textOf = (moment: Temporal.Instant) => moment.toString({ smallestUnit: "millisecond" });

/** Nothing if this is no name of a zone. */
function dayIn(zone: unknown, now: number): Temporal.PlainDate | undefined {
  // The length first, so that nobody reads a very long one.
  if (typeof zone !== "string" || zone.length > longestZone || !/^[A-Za-z]/.test(zone)) {
    return undefined;
  }
  try {
    // Without `Intl`, which takes 15 times as long. A question can have thousands of zones.
    const there = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone);
    // It also reads a zone out of a time, such as "T00Z". Then it is called something else.
    return there.timeZoneId.toLowerCase() === zone.toLowerCase() ? there.toPlainDate() : undefined;
  } catch {
    return undefined; // Its error quotes the text, so it goes no further.
  }
}

/** A week begins on Monday. */
function firstOf(span: keyof typeof spans, day: Temporal.PlainDate): Temporal.PlainDate {
  switch (span) {
    case "week":
      return day.subtract({ days: day.dayOfWeek - 1 });
    case "month":
      return day.with({ day: 1 });
    case "year":
      return day.with({ month: 1, day: 1 });
    default:
      return day;
  }
}
