// The changes that no migration can make (RFC 18 rule 12).
import { safeValue } from "@unpublished/contracts";
import type { Place } from "@unpublished/schema";

export interface UnsupportedChange {
  readonly code: "migration.unsupported_change";
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}

export const refusal = (
  place: string,
  message: string,
  fix = "Take this change back, or add a new field instead.",
): UnsupportedChange => ({
  code: "migration.unsupported_change",
  message,
  where: [{ place }],
  fix,
});

export const refusedRemoval = (place: string, what: string) =>
  refusal(
    place,
    `${what} cannot be removed or get another text. Records can have it, and nobody has said what they get instead.`,
  );

export function refusedSetting(place: string, key: string, from: unknown, to: unknown) {
  const [was, wanted] = [from, to].map((value) => (value === undefined ? "nothing" : safeValue(value)));
  return refusal(
    `${place}: ${key}`,
    `This cannot change from ${was} to ${wanted} in a collection that exists. It is the setting ${key} of ${place}.`,
  );
}
