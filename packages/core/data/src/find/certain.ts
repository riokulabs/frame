// A question of code that has to be certain that nothing is hidden from it (RFC 27 rule 49).
import type { Access, Principal } from "@unpublished/access";
import { type Checked, type CheckedCondition, loadedPart, type Part } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { collectionIn, type Model, placeIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import type { ReadQuestion } from "./read-question.ts";

export interface Bearers {
  readonly model: Model;
  readonly access: Pick<Access, "wholly">;
  /** All of them have to be allowed. */
  readonly bearers: readonly Principal[];
}
interface Need {
  readonly collection: Ref;
  /** Absent: only its records. */
  readonly field?: Part;
}

/**
 * The question as it is compared then. Refuses who may not read everything in it, whether something is hidden or not.
 * `summed` is a field that is added up.
 */
export function certainOf({ model, access, bearers }: Bearers, question: ReadQuestion, summed?: Part): ReadQuestion {
  const { asked, needs } = readCertain(question, "");
  const all = summed === undefined ? needs : [...needs, { collection: question.collection, field: summed }];
  const isAllowed = all.every(({ collection, field }) => {
    const part = field && loadedPart(field);
    // Every grant for reading covers the system fields (RFC 22 rule 9).
    const own = part === undefined || "system" in part ? undefined : part;
    return access.wholly(bearers, `${collectionIn(model, collection).name}.read`, own);
  });
  if (!isAllowed) {
    const message =
      "To be certain, everybody for whom this runs has to be allowed to read all that the question is about.";
    throw new RaisedDataError("access.denied", message);
  }
  return asked;
}

function readCertain(question: ReadQuestion, place: string): { asked: ReadQuestion; needs: readonly Need[] } {
  const { collection, where, sort, include } = question;
  const compared = where && linksIn(where, collection, placeIn(place, "where"));
  const inside = include.map((one) => ({
    one,
    ...readCertain(one.question, placeIn(placeIn(place, "include"), one.name)),
  }));
  return {
    asked: {
      ...{ ...question, include: inside.map(({ one, asked }) => ({ ...one, question: asked })) },
      ...(compared && { where: compared.where }),
    },
    needs: [
      ...[{ collection }, ...(compared?.needs ?? [])],
      ...sort.flatMap(({ over }) => (over === undefined ? [] : [{ collection: over.collection }])),
      ...inside.flatMap(({ needs }) => needs),
    ],
  };
}

/**
 * A relation is compared like any other field: the link itself counts, also if its target is gone. The rest of the
 * condition stays a filter, for which an empty field differs from every value: a record left out would be a wrong "none".
 */
function linksIn(where: Checked, collection: Ref, place: string): { where: Checked; needs: readonly Need[] } {
  const needs: Need[] = [];
  const read = (condition: CheckedCondition): CheckedCondition => {
    if ("and" in condition) {
      return { and: condition.and.map(read) };
    }
    if ("or" in condition) {
      return { or: condition.or.map(read) };
    }
    if ("not" in condition) {
      return { not: read(condition.not) };
    }
    if ("relation" in condition) {
      throw new TypeError(
        `${place}: with "certain", a condition cannot go through a relation. Compare the relation itself.`,
      );
    }
    const { collection: target, ...comparison } = condition;
    needs.push({ collection, field: condition.field }, ...(target === undefined ? [] : [{ collection: target }]));
    // Whoever may read every target sees every link.
    return condition.several ? condition : comparison;
  };
  return { where: { ...where, condition: read(where.condition) }, needs };
}
