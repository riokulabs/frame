// Reads a condition that is written as a function (RFC 22 rules 10 and 15).
import type { Checked } from "@unpublished/conditions";
import { type Ref, type RuleFunction, type RuleRead, readRule, safeText, safeValue } from "@unpublished/contracts";
import { type Model, readCondition } from "@unpublished/schema";

export type Report = (place: string, message: string, fix: string) => void;

interface About {
  readonly model: Model;
  /** Absent if nobody knows which record it is about. Then only the function itself is checked. */
  readonly collection: Ref | undefined;
  readonly report: Report;
}

const arrow =
  "write an arrow function with one expression, such as `({ record }) => record.team.isSet()`. What has to be decided " +
  "goes into a function of its own, which this one calls.";

/** Calls it once, and only if its text shows that JavaScript drops nothing in it. */
export function readFunction(given: unknown, place: string, { model, collection, report }: About): Checked | undefined {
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
  return checkCondition(read.condition, place, { model, collection, report });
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

/** Without a session nobody knows the member, so the comparison is then unknown and lets nobody through. */
/** What a condition may ask of whoever asks, by the name of the param. */
export const knownParams = { member: { type: "id", list: false } } as const;

function checkCondition(
  written: unknown,
  place: string,
  { model, collection, report }: About & { readonly collection: Ref },
): Checked | undefined {
  const outcome = readCondition(model, collection, written, { kind: "access", params: knownParams });
  if (outcome.ok) {
    return outcome.checked;
  }
  const missing = new Map(notYet(written, ""));
  for (const { field = "", message } of outcome.faults) {
    const at = field === "" ? place : `${place}.${field}`;
    report(at, missing.get(field) ?? message, "correct this part of the condition.");
  }
  if (outcome.more) {
    report(place, "This condition has more mistakes than these.", "correct them first.");
  }
  return undefined;
}

/** What rule 13 and 14 allow and is not built yet, by its place. No form of a condition has it, so it is refused. */
function notYet(written: unknown, place: string): [place: string, message: string][] {
  if (typeof written !== "object" || written === null) {
    return [];
  }
  if ("readable" in written) {
    return [[place, "`isReadable` cannot be used yet."]];
  }
  if ("attribute" in written) {
    const name = `principal.${safeText(String(written.attribute))}`;
    return [[place, `There is no ${name}. Only \`principal.member\` can be used yet.`]];
  }
  return Object.entries(written).flatMap(([key, inside]) =>
    notYet(inside, Array.isArray(written) ? `${place}[${key}]` : `${place}${place === "" ? "" : "."}${key}`),
  );
}
