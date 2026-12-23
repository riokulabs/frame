// Whether a field can be read on every record that somebody can read (RFC 22 rule 35).
import { type Part as FieldPart, loadedPart, type Plain } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { Principal, RuleOf } from "./rule-of.ts";

/** Whoever orders by another field, or counts with it, would learn of values that they may not see. */
export type Everywhere = (principals: readonly Principal[], collection: Ref, field: FieldPart) => boolean;

export const everywhereIn =
  (model: Model, ruleOf: RuleOf): Everywhere =>
  (principals, { owner, id }, field) => {
    const found = [...model.collections, ...model.core].find((one) => one.owner === owner && one.id === id);
    const rule = found && ruleOf(principals, `${found.name}.read`);
    if (rule === undefined || rule.never) {
      return false;
    }
    // Every grant for reading covers the system fields (rule 9).
    const part = loadedPart(field);
    const covers = (fields: ReadonlySet<string>) => "system" in part || fields.has(`${part.owner}.${part.id}`);
    return rule.sides.every(
      ({ parts }) =>
        parts.every(({ fields }) => covers(fields)) ||
        parts.some(({ before, fields }) => isAlways(before) && covers(fields)),
    );
  };

export const isAlways = (plain: Plain) => "and" in plain && plain.and.length === 0;
