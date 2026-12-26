// Reads a restriction and an attribute (RFC 22 rules 4, 5, 7 and 23).
import { type Ref, safeText, safeValue } from "@unpublished/contracts";
import { hasTurnedReadable, type ReadAttribute } from "./expand.ts";
import { noSize } from "./limits.ts";
import { type ReadCondition, readFunction } from "./read-function.ts";
import { type Around, checkKeys, collectionNamed, entriesOf, readHistory, rightOf } from "./read-rules.ts";

export interface ReadRestriction {
  readonly right: string;
  /** Of the record that it is about. */
  readonly collection: Ref;
  readonly must: ReadCondition;
  readonly message: string;
  /** Without it, one for reading closes the history of every record of the collection. */
  readonly opensPast: boolean;
}

const longestMessage = 200;

/** `given` is what `defineRestriction` gave. */
export function readRestriction(given: ReadonlyMap<string, unknown>, around: Around): ReadRestriction | undefined {
  const { model, attributes, report } = around;
  const right = rightOf(given.get("right"), "right", around);
  if (right?.keys.length === 0) {
    const message = `${safeText(right.name)} is about no record, so a restriction has nothing to look at.`;
    report("right", message, "check it in the action, or restrict a right that is about a record.");
  }
  const rule = entriesOf(given.get("written"));
  if (rule === undefined) {
    return report("", "This restriction is no plain object.", "write `{ must, message }`.") as undefined;
  }
  checkKeys(rule, ["must", "message", "history"], "", report);
  const history = rule.get("history");
  if (history !== undefined && right !== undefined && right.isReading !== true) {
    const text = `A restriction for ${safeText(right.name)} cannot have "history".`;
    report("history", text, "take it out. Only one for reading can leave the history open.");
  }
  const opensPast = history !== undefined && readHistory(history, "history", report);
  const message = rule.get("message");
  const length = typeof message === "string" ? [...message].length : 0;
  if (length < 1 || length > longestMessage) {
    report("message", `This is no text of 1 to ${longestMessage} characters.`, "say why somebody is refused.");
  }
  const must = conditionOf(rule, "must", { model, collection: right?.collection, attributes, report });
  if (must !== undefined && hasTurnedReadable(must.condition)) {
    const text = "Here `isReadable()` is turned around, so somebody who may read less would get more.";
    const fix =
      "take away the `not`, `none` or `notIn` around it. It counts too if the `isReadable()` stands in an attribute.";
    report("must", text, fix);
  }
  return right?.collection === undefined || must === undefined || typeof message !== "string"
    ? undefined
    : { right: right.name, collection: right.collection, must, message, opensPast };
}

/** `given` is what `defineAttribute` gave. */
export function readAttribute(
  given: ReadonlyMap<string, unknown>,
  { model, report }: Pick<Around, "model" | "report">,
): ReadAttribute {
  const rule = entriesOf(given.get("written"));
  if (rule === undefined) {
    report("", "This attribute is no plain object.", "write `{ from, where }`.");
    return { from: undefined, condition: undefined, size: noSize };
  }
  checkKeys(rule, ["from", "where"], "", report);
  const name = rule.get("from");
  const from = collectionNamed(model, name);
  // One that is there but undefined was reported with the keys.
  if (from === undefined && (name !== undefined || !rule.has("from"))) {
    const message = name === undefined ? "The collection is missing." : `There is no collection ${safeValue(name)}.`;
    report("from", message, "write the name of the collection whose records it stands for.");
  }
  const where = conditionOf(rule, "where", { model, collection: from, attributes: undefined, report });
  return { from: from && { owner: from.owner, id: from.id }, condition: where?.condition, size: where?.size ?? noSize };
}

/** The condition that has to be there. One that is there but undefined was reported with the keys. */
function conditionOf(
  rule: ReadonlyMap<string, unknown>,
  key: "must" | "where",
  about: Parameters<typeof readFunction>[2],
): ReadCondition | undefined {
  if (!rule.has(key)) {
    return about.report(key, "The condition is missing.", `write \`${key}\` as a function.`) as undefined;
  }
  return rule.get(key) === undefined ? undefined : readFunction(rule.get(key), key, about);
}
