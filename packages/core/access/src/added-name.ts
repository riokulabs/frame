// Helps whoever writes a field that a plugin added with a dot, as in "csat.skip" (RFC 49 rule 9).
import { safeValue } from "@unpublished/contracts";
import type { Collection, CoreCollection } from "@unpublished/schema";

/** What to write instead, if one of these has an added field that is meant by it. */
export function fixForAdded(
  collections: readonly (Collection | CoreCollection)[],
  written: unknown,
): string | undefined {
  const name = typeof written === "string" ? written.replace(".", "_") : undefined;
  const isAdded = collections.some(
    (one) =>
      "fields" in one &&
      one.fields.some((field) => field.owner !== one.owner && field.name === name && name !== written),
  );
  return isAdded ? `write ${safeValue(name)}, the name of the field that a plugin added.` : undefined;
}

/** `record.csat.skip` arrives like the field "skip" behind a relation "csat". Gives "csat.skip" for it. */
export function withDot(condition: unknown): unknown {
  const { relation, some, field } = Object(condition);
  if (relation === undefined) {
    return field;
  }
  let inner = Object(some);
  while (inner.not !== undefined) {
    inner = Object(inner.not);
  }
  return `${relation}.${inner.field ?? inner.relation ?? inner.readable}`;
}
