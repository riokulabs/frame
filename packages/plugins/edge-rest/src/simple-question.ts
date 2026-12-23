// A question in the address, such as `?filter[status]=open&sort=-createdAt` (RFC 37 rules 17 to 22).
import type { DescribedCollection, DescribedField, Question } from "@unpublished/sdk";

type Query = readonly (readonly [name: string, value: string])[];

interface Fault {
  readonly field?: string;
  readonly expected?: string;
}
/** What `failed` of the context takes. It names places in the address, and never a value. */
export interface QuestionFailure {
  readonly code: string;
  readonly message?: string;
  readonly fields?: readonly string[];
  readonly faults?: readonly Fault[];
  readonly more?: boolean;
}
export type SimpleQuestion =
  | {
      readonly ok: true;
      readonly question: Question;
      /** Gives a failure of `find` with the names that stand in the address (rule 22). */
      asInAddress(failure: QuestionFailure): QuestionFailure;
    }
  | { readonly ok: false; readonly failure: QuestionFailure };

const most = { filters: 10, faults: 20, name: 100 };

/** A value of the wrong kind gives nothing. */
type Read = (text: string) => unknown;
const toBoolean: Read = (text) => (text === "true" ? true : text === "false" ? false : undefined);
/** One that JavaScript would round is refused, and not changed. */
const toWhole: Read = (text) =>
  /^(?:0|-?[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined;
const toFloat: Read = (text) =>
  /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined;
const toText: Read = (text) => text;

interface Kind {
  readonly read: Read;
  readonly expected: string;
}
const aBoolean: Kind = { read: toBoolean, expected: "true or false" };
const aWhole: Kind = { read: toWhole, expected: "a whole number, such as 25" };
const aText: Kind = { read: toText, expected: "a text" };
const kinds: Partial<Record<DescribedField["type"], Kind>> = {
  boolean: aBoolean,
  integer: aWhole,
  number: aWhole,
  float: { read: toFloat, expected: "a number, such as 2.5" },
};

const names: Kind = {
  read: (text) => (text === "" ? undefined : text.split(",")),
  expected: "names of fields, with a comma between them",
};
/** Everything but the filters. What a value may be beyond its type, `find` says. */
const settings: ReadonlyMap<string, Kind> = new Map([
  ["select", names],
  ["sort", names],
  ["limit", aWhole],
  ["after", aText],
  ["offset", aWhole],
  ["count", aText],
  ["strong", aBoolean],
]);
const known = `filter[<field>], ${[...settings.keys()].join(", ")}`;

/** Addresses are kept in logs, also by programs on the way. */
const document = "send the question as a document, with QUERY, or with POST and .query behind the address";

interface Filter {
  /** As it stands in the address. */
  readonly name: string;
  readonly field: string;
  readonly op: string;
  readonly values: string[];
}

/** Reads what stands behind the `?`. All mistakes come at once. */
export function simpleQuestion(collection: DescribedCollection, query: Query): SimpleQuestion {
  const faults: Fault[] = [];
  const refuse = (name: string, expected: string): undefined => {
    faults.push({ field: name.slice(0, most.name), expected });
  };
  const given = new Map<string, unknown>();
  const filters = new Map<string, Filter>();
  for (const [name, value] of query) {
    const kind = settings.get(name);
    const filter = filterIn(name, value);
    if (filter !== undefined) {
      const key = JSON.stringify([filter.field, filter.op]);
      const before = filters.get(key);
      if (before === undefined) {
        filters.set(key, filter);
      } else if (filter.op === "in") {
        before.values.push(value);
      } else {
        refuse(name, "this only once");
      }
    } else if (kind === undefined) {
      refuse(name, `one of these: ${known}`);
    } else if (given.has(name)) {
      refuse(name, "this only once");
    } else {
      given.set(name, kind.read(value) ?? refuse(name, kind.expected));
    }
  }
  if (filters.size > most.filters) {
    refuse("filter", `at most ${most.filters} filters. For more, ${document}`);
  }
  const asked = [...filters.values()].slice(0, most.filters);
  const conditions = asked.map((filter) => conditionOf(collection, filter, refuse));
  if (faults.length > 0) {
    return { ok: false, failure: refusal(faults) };
  }
  return {
    ok: true,
    question: {
      from: collection.name,
      ...(conditions.length === 0 ? {} : { where: { and: conditions } }),
      ...Object.fromEntries(given),
    },
    asInAddress: (failure) => translated(failure, asked),
  };
}

function filterIn(name: string, value: string): Filter | undefined {
  const [, field, op = "eq"] = /^filter\[([^[\]]+)\](?:\[([^[\]]+)\])?$/.exec(name) ?? [];
  return field === undefined ? undefined : { name, field, op, values: [value] };
}

type Refuse = (name: string, expected: string) => undefined;

function conditionOf({ fields }: DescribedCollection, filter: Filter, refuse: Refuse): unknown {
  const { name, field, op, values } = filter;
  const described = Object.hasOwn(fields, field) ? fields[field] : undefined;
  if (described === undefined) {
    return refuse(name, `a field of this collection. For one of a related record, ${document}`);
  }
  if (described.type === "money") {
    return refuse(name, `a field that is no money. For this one, ${document}`);
  }
  if (described.personal) {
    return refuse(name, `a field that is not personal, because addresses are kept in logs. For this one, ${document}`);
  }
  if (!described.compares.includes(op)) {
    return refuse(name, `one of these comparisons: ${described.compares.join(", ")}`);
  }
  const { read, expected } = op === "isEmpty" ? aBoolean : (kinds[described.type] ?? aText);
  const all = values.map(read);
  if (all.includes(undefined)) {
    return refuse(name, expected);
  }
  const [value] = all;
  if (op === "isEmpty") {
    return value === true ? { field, op } : { not: { field, op } };
  }
  return { field, op, value: op === "in" ? all : value };
}

function refusal(faults: readonly Fault[], hasMore = false): QuestionFailure {
  const named = faults.slice(0, most.faults);
  const fields = [...new Set(named.flatMap(({ field }) => field ?? []))];
  return {
    code: "request.invalid",
    message: `The question in the address cannot be used: ${fields.join(", ")}`,
    fields,
    faults: named,
    ...(hasMore || faults.length > most.faults ? { more: true } : {}),
  };
}

/** Other codes name fields and no places, except for a question that is too large. */
function translated(failure: QuestionFailure, filters: readonly Filter[]): QuestionFailure {
  const { code, fields = [], faults, more = false } = failure;
  if (code !== "input.invalid" && code !== "data.query_too_large") {
    return failure;
  }
  const inAddress = (place: string): string => {
    const [, at] = /^where\.and\[(\d+)\]/.exec(place) ?? [];
    return (at === undefined ? /^\w+/.exec(place)?.[0] : filters[Number(at)]?.name) ?? place;
  };
  const named = (faults ?? fields.map((field): Fault => ({ field }))).map((fault) =>
    fault.field === undefined ? fault : { ...fault, field: inAddress(fault.field) },
  );
  const refused = refusal(named, more);
  return code === "input.invalid" ? refused : { ...failure, ...refused, code };
}

/** What stands behind the `?` of the next page: the same question, from this mark on (rule 22). */
export function nextQuery(query: Query, next: string): string {
  const same = query.filter(([name]) => name !== "after" && name !== "offset");
  return [...same, ["after", next] as const].map((pair) => pair.map(encodeURIComponent).join("=")).join("&");
}
