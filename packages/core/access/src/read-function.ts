// Reads a condition that is written as a function (RFC 22 rules 10 and 15).
import type { Checked } from "@unpublished/conditions";
import {
  isPathStep,
  type Ref,
  type RuleFunction,
  type RuleRead,
  readRule,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import {
  type Collection,
  type CoreCollection,
  type Field,
  type Model,
  readCondition,
  relationsOf,
} from "@unpublished/schema";
import { fixForAdded, withDot } from "./added-name.ts";
import { type Attributes, expand, readableParam } from "./expand.ts";
import { type Size, sizeOf } from "./limits.ts";
import { type Report, reportThrown } from "./report.ts";

export interface ReadCondition extends Checked {
  /** Where it stands in its grant or restriction. */
  readonly place: string;
  readonly size: Size;
}

interface About {
  readonly model: Model;
  /** Absent if nobody knows which record it is about. Then only the function itself is checked. */
  readonly collection: Ref | undefined;
  /** Those that the condition may use. Absent in an attribute, which may use none. */
  readonly attributes: Attributes | undefined;
  readonly report: Report;
}

const arrow =
  "write an arrow function with one expression, such as `({ record }) => record.team.isSet()`. What has to be decided " +
  "goes into a function of its own, which this one calls.";

/** Calls it once, and only if its text shows that JavaScript drops nothing in it. */
export function readFunction(given: unknown, place: string, about: About): ReadCondition | undefined {
  const { collection, report } = about;
  const why = refusedText(given);
  if (why !== undefined) {
    return report(place, why, arrow) as undefined;
  }
  let read: RuleRead;
  try {
    read = readRule(given as RuleFunction);
  } catch (error) {
    return reportThrown(report, place, error) as undefined;
  }
  report.saw(read);
  const isWhole = checkParts(read, place, report);
  if (!isWhole || collection === undefined) {
    return undefined;
  }
  return checkCondition(read.condition, place, { ...about, collection });
}

const comment = String.raw`\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r\u2028\u2029]*[\n\r\u2028\u2029]`;
const gap = String.raw`(?:\s|${comment})*`;
const word = String.raw`[\p{ID_Continue}$]+`;
/** An arrow function up to the first character of its body: names only, and no `{` that would begin a block. */
const beginning = new RegExp(
  String.raw`^(?:${word}|\((?:\s|${comment}|[\p{ID_Continue}$,:{}])*\))${gap}=>${gap}[^\s{\/]`,
  "u",
);

function refusedText(given: unknown): string | undefined {
  if (typeof given !== "function") {
    return "This is no function.";
  }
  const text = Function.prototype.toString.call(given);
  if (!beginning.test(text)) {
    return "This is no arrow function with one expression, so a part of it could be left out without a word.";
  }
  const sign = ["&&", "||", "?"].find((one) => text.includes(one));
  return (
    sign &&
    `This function has ${sign} in its text, also if only in a comment. JavaScript drops one side of it without a word.`
  );
}

/** Whether each condition that was made in it is part of the result, once. */
function checkParts({ condition, unused, repeated, foreign }: RuleRead, place: string, report: Report): boolean {
  if (foreign.length > 0) {
    const message = "A condition is expected here or in a part of it, and something else was given.";
    const fix =
      "give only conditions that are made in this function, about the record that it asks for. A comparison of " +
      "JavaScript, such as `===`, is none.";
    report(place, message, fix);
  }
  for (const one of unused) {
    const message = `This condition is made and then dropped: ${safeValue(one)}`;
    report(place, message, "join it with `.and` or `.or`, or take it out.");
  }
  for (const one of repeated) {
    report(place, `This condition is used more than once: ${safeValue(one)}`, "make it anew for each place.");
  }
  return condition !== undefined && foreign.length + unused.length + repeated.length === 0;
}

/**
 * What a condition may ask of whoever asks, by the name of the param. Without a session nobody knows the member, so the
 * comparison is then unknown and lets nobody through.
 */
export const knownParams = { member: { type: "id", list: false } } as const;

const tooMany = "This condition has more mistakes than these.";

function checkCondition(
  asked: unknown,
  place: string,
  { model, collection, attributes: given, report }: About & { readonly collection: Ref },
): ReadCondition | undefined {
  const wide = widePaths(model, collectionIn(model, collection), asked);
  if (wide.length > 0) {
    for (const { at, relation } of wide) {
      const several = `several records can stand behind ${safeValue(relation)}, so a path cannot go on from there.`;
      const fix = `say which of them you mean: \`related(record, ${safeValue(relation)})\` with \`some\`, \`every\` or \`none\`.`;
      report(at === "" ? place : `${place}.${at}`, `In a condition, ${several}`, fix);
    }
    return undefined;
  }
  const written = withCurrencies(asked, model, collectionIn(model, collection));
  const attributes: Attributes = given ?? new Map();
  const known = Object.fromEntries(
    [...attributes.keys(), readableParam].map((name) => [name, { type: "id", list: true }]),
  );
  const outcome = readCondition(model, collection, withParams(written), {
    ...{ kind: "access", params: { ...known, ...knownParams } },
  });
  const at = (field: string) => (field === "" ? place : `${place}.${field}`);
  const refuse = (field: string, name: string) => report(at(field), ...misplaced(name, given));
  const refuseReadable = (field: string) => report(at(field), ...notBehindRelation);
  if (!outcome.ok) {
    const special = new Map(specialIn(written, ""));
    for (const { field = "", message } of outcome.faults) {
      const what = special.get(field);
      const owner = field.replace(/\.?value$/u, "");
      if (what === undefined && owner !== field && special.get(owner) === readable) {
        refuseReadable(owner);
      } else if (what === undefined) {
        const comparison = partAt(written, field.replace(/\.?(?:field|relation)$/u, ""));
        const fix = fixForAdded(model.collections, withDot(comparison)) ?? "correct this part of the condition.";
        report(at(field), withPart(partAt(written, field), message), fix);
      } else if (what === readable) {
        report(at(field), "`isReadable` takes no value.", "write `isReadable()`.");
      } else {
        refuse(field, what.attribute);
      }
    }
    if (outcome.more) {
      report(place, tooMany, "correct them first.");
    }
    return undefined;
  }
  const { condition } = outcome.checked;
  return {
    ...{ kind: "access", place, size: sizeOf(condition, attributes) },
    condition: expand(condition, collection, { attributes, refuse, refuseReadable }),
  };
}

/** The same for a condition that is plain data. It cannot name an attribute, because a plugin is no member (rule 18). */
export function readWritten(
  given: unknown,
  place: string,
  { model, collection, report }: About,
): ReadCondition | undefined {
  if (collection === undefined) {
    return undefined;
  }
  const outcome = readCondition(model, collection, given, { kind: "access", params: knownParams });
  if (outcome.ok) {
    return { ...outcome.checked, place, size: sizeOf(outcome.checked.condition, new Map()) };
  }
  for (const { field, message } of outcome.faults) {
    const at = field === undefined ? place : `${place}.${field}`;
    const part = partAt(given, field ?? "");
    if (partAt(part, "attribute") === undefined) {
      report(at, withPart(part, message), "correct this part of the condition.");
    } else {
      const fix = "take this comparison out, or compare with a value that stands in the manifest.";
      report(at, "A plugin cannot use an attribute, because it is no member.", fix);
    }
  }
  if (outcome.more) {
    report(place, tooMany, "correct them first.");
  }
  return undefined;
}

/** What stands at this place of a written condition, such as `and[0].value`. Runs no getter. */
const partAt = (written: unknown, place: string): unknown =>
  (place.match(/[^.[\]]+/gu) ?? []).reduce<unknown>(
    (inside, key) => Object.getOwnPropertyDescriptor(Object(inside), key)?.value,
    written,
  );

const notBehindRelation = [
  "`isReadable()` stands only behind a relation.",
  "ask it of a relation, such as `record.ticket.isReadable()`.",
] as const;

/** Names what stands there: whoever wrote `record.prio.ne("a")` never wrote "field" or "value". */
const withPart = (part: unknown, message: string): string =>
  ["string", "number", "boolean"].includes(typeof part) ? `${safeValue(part)} cannot stand here. ${message}` : message;

function misplaced(name: string, attributes: Attributes | undefined): [message: string, fix: string] {
  const shown = `principal.${safeText(name)}`;
  if (attributes === undefined) {
    return [`An attribute cannot use ${shown}, only \`principal.member\`.`, "write its condition here again."];
  }
  return attributes.has(name)
    ? [
        `${shown} cannot stand here.`,
        "use it only in `in` or `notIn`, for `id` or for a relation to the collection that the attribute is about.",
      ]
    : [`There is no ${shown}.`, "write it with `defineAttribute`, or use `principal.member`."];
}

type AnyCollection = Collection | CoreCollection;
const collectionIn = ({ collections, core }: Model, { owner, id }: Ref): AnyCollection | undefined =>
  [...collections, ...core].find((one) => one.owner === owner && one.id === id);

const fieldsOf = (collection: AnyCollection | undefined): ReadonlyMap<unknown, Field> =>
  new Map(collection !== undefined && "fields" in collection ? collection.fields.map((one) => [one.name, one]) : []);

interface WidePath {
  readonly at: string;
  readonly relation: string;
}
/** Each relation in a path that can lead to more than one record, wherever it stands. */
function widePaths(model: Model, collection: AnyCollection | undefined, written: unknown, at = ""): WidePath[] {
  if (typeof written !== "object" || written === null) {
    return [];
  }
  const name = "relation" in written ? written.relation : undefined;
  const relation = collection && relationsOf(model, collection).find((one) => one.name === name);
  const about = name === undefined ? collection : relation && collectionIn(model, relation.collection);
  const isWide = relation?.isSingle === false && isPathStep(written);
  return [
    ...(isWide ? [{ at, relation: relation.name }] : []),
    ...Object.entries(written).flatMap(([key, inside]) =>
      widePaths(model, about, inside, Array.isArray(written) ? `${at}[${key}]` : `${at}${at === "" ? "" : "."}${key}`),
    ),
  ];
}

/** Where a relation leads, that of the record or one of others that points to it. A wrong name leads nowhere. */
function relatedIn(model: Model, from: AnyCollection | undefined, name: unknown): AnyCollection | undefined {
  const own = fieldsOf(from).get(name);
  if (own !== undefined) {
    return own.type === "relation" ? collectionIn(model, own.target) : undefined;
  }
  return from?.pointedAtBy
    .map(({ collection }) => collectionIn(model, collection))
    .find((other) => [...fieldsOf(other).keys()].some((field) => `${other?.name}.${field}` === name));
}

/**
 * `record.fee.currency` arrives like a field behind a relation, because `contracts` knows no model. Where `fee` is a `money`,
 * it becomes the one name "fee.currency" (rule 12). Anything else stays as it is.
 */
function withCurrencies(written: unknown, model: Model, collection: AnyCollection | undefined): unknown {
  if (Array.isArray(written)) {
    return written.map((one) => withCurrencies(one, model, collection));
  }
  if (typeof written !== "object" || written === null || "op" in written) {
    return written;
  }
  const isRelation = "relation" in written;
  if (isRelation && "some" in written && fieldsOf(collection).get(written.relation)?.type === "money") {
    return currencyOf(written.relation, written.some) ?? written;
  }
  const about = isRelation ? relatedIn(model, collection, written.relation) : collection;
  return Object.fromEntries(Object.entries(written).map(([key, part]) => [key, withCurrencies(part, model, about)]));
}

/** `asked` is one comparison, or its opposite. */
function currencyOf(amount: unknown, asked: unknown): object | undefined {
  if (typeof asked !== "object" || asked === null) {
    return undefined;
  }
  if ("not" in asked) {
    const inner = currencyOf(amount, asked.not);
    return inner && { not: inner };
  }
  return "field" in asked && asked.field === "currency" ? { ...asked, field: `${amount}.currency` } : undefined;
}

/** The written form of RFC 21 knows params, and no attributes. */
function withParams(written: unknown): unknown {
  if (Array.isArray(written)) {
    return written.map(withParams);
  }
  if (typeof written !== "object" || written === null) {
    return written;
  }
  if ("attribute" in written) {
    // Nobody can write `isReadable()` as if it were an attribute.
    return { param: written.attribute === readableParam ? null : written.attribute };
  }
  return "readable" in written && !("value" in written)
    ? { field: written.readable, op: "in", value: { param: readableParam } }
    : Object.fromEntries(Object.entries(written).map(([key, inside]) => [key, withParams(inside)]));
}

const readable = "readable";
/** What only a rule can have, by its place: an attribute, or `isReadable`. */
function specialIn(
  written: unknown,
  place: string,
): [place: string, what: typeof readable | { readonly attribute: string }][] {
  if (typeof written !== "object" || written === null) {
    return [];
  }
  if ("readable" in written) {
    return [[place, readable]];
  }
  if ("attribute" in written) {
    return [[place, { attribute: String(written.attribute) }]];
  }
  return Object.entries(written).flatMap(([key, inside]) =>
    specialIn(inside, Array.isArray(written) ? `${place}[${key}]` : `${place}${place === "" ? "" : "."}${key}`),
  );
}
