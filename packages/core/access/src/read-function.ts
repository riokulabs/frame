// Reads a condition that is written as a function (RFC 22 rules 10 and 15).
import type { Checked } from "@unpublished/conditions";
import { type Ref, type RuleFunction, type RuleRead, readRule, safeText, safeValue } from "@unpublished/contracts";
import { type Model, readCondition } from "@unpublished/schema";
import { type Attributes, expand } from "./expand.ts";

export type Report = (place: string, message: string, fix: string) => void;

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
export function readFunction(given: unknown, place: string, about: About): Checked | undefined {
  const { collection, report } = about;
  const why = refusedText(given);
  if (why !== undefined) {
    return report(place, why, arrow) as undefined;
  }
  let read: RuleRead;
  try {
    read = readRule(given as RuleFunction);
  } catch (error) {
    return report(place, `This function throws an error: ${textOf(error)}`, "correct the function.") as undefined;
  }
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

function textOf(error: unknown): string {
  try {
    return safeText(String(error instanceof Error ? error.message : error));
  } catch {
    return "one that cannot be shown.";
  }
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
  written: unknown,
  place: string,
  { model, collection, attributes, report }: About & { readonly collection: Ref },
): Checked | undefined {
  const known = Object.fromEntries([...(attributes?.keys() ?? [])].map((name) => [name, { type: "id", list: true }]));
  const outcome = readCondition(model, collection, withParams(written), {
    ...{ kind: "access", params: { ...known, ...knownParams } },
  });
  const at = (field: string) => (field === "" ? place : `${place}.${field}`);
  const refuse = (field: string, name: string) => report(at(field), ...misplaced(name, attributes));
  if (!outcome.ok) {
    const special = new Map(specialIn(written, ""));
    for (const { field = "", message } of outcome.faults) {
      const what = special.get(field);
      if (what === undefined) {
        report(at(field), message, "correct this part of the condition.");
      } else if (what === readable) {
        report(at(field), "`isReadable` cannot be used yet.", "correct this part of the condition.");
      } else {
        refuse(field, what.attribute);
      }
    }
    if (outcome.more) {
      report(place, tooMany, "correct them first.");
    }
    return undefined;
  }
  const condition = expand(outcome.checked.condition, collection, "", { attributes: attributes ?? new Map(), refuse });
  return { kind: "access", condition };
}

/** The same for a condition that is plain data. It cannot name an attribute, because a plugin is no member (rule 18). */
export function readWritten(given: unknown, place: string, { model, collection, report }: About): Checked | undefined {
  if (collection === undefined) {
    return undefined;
  }
  const outcome = readCondition(model, collection, given, { kind: "access", params: knownParams });
  if (outcome.ok) {
    return outcome.checked;
  }
  for (const { field, message } of outcome.faults) {
    report(field === undefined ? place : `${place}.${field}`, message, "correct this part of the condition.");
  }
  if (outcome.more) {
    report(place, tooMany, "correct them first.");
  }
  return undefined;
}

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

/** The written form of RFC 21 knows params, and no attributes. */
function withParams(written: unknown): unknown {
  if (Array.isArray(written)) {
    return written.map(withParams);
  }
  if (typeof written !== "object" || written === null) {
    return written;
  }
  return "attribute" in written
    ? { param: written.attribute }
    : Object.fromEntries(Object.entries(written).map(([key, inside]) => [key, withParams(inside)]));
}

const readable = "readable";
/** What only a rule can have, by its place: an attribute, or `isReadable`, which no form of a condition has yet. */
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
