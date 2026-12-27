// What a plan changes, in words and for a program (S-023.1), and what it leaves as it is (RFC 26 rule 50).
import { safeText } from "@unpublished/contracts";
import type { Change, Cost, Migration } from "@unpublished/database";
import type { Ref } from "@unpublished/schema";
import type { CliProblem } from "./answer.ts";

const isSame = (a: Ref | undefined, b: Ref | undefined) => a?.owner === b?.owner && a?.id === b?.id;

/** What was removed has its name in `from`. */
function namesOf({ model, hidden }: Migration, { collection, field, change, from }: Change) {
  const removed = change === "remove" ? (from as { readonly name?: string } | undefined)?.name : undefined;
  const holder = [...model.collections, ...hidden].find((one) => isSame(one, collection));
  const own = field && (holder?.fields.find((one) => isSame(one, field))?.name ?? removed ?? field.id);
  const names = [holder?.name ?? (field === undefined ? removed : undefined) ?? collection.id, own];
  return names.filter((name) => name !== undefined).map(safeText);
}

export const costs: Readonly<Record<Cost, string>> = {
  nothing: "nothing stored changes",
  instant: "instant",
  "every-record": "works through every record",
  removes: "removes data",
};

/** Such as `add ticket.priority (app): instant`. */
export function changeInWords(migration: Migration, change: Change): string {
  const { postgres, mariadb } = change.cost;
  const cost =
    postgres === mariadb ? costs[postgres] : `${costs[postgres]} on PostgreSQL, ${costs[mariadb]} on MariaDB`;
  const part = change.part === undefined ? "" : ` ${safeText(change.part)}`;
  const before = change.change === "rename" ? `, before: ${safeText(String(change.from))}` : "";
  const owner = safeText((change.field ?? change.collection).owner);
  return `${change.change} ${namesOf(migration, change).join(".")}${part} (${owner}${before}): ${cost}`;
}

/** Each new field with a default and no fill value. Who reads the default would expect it on the old records too. */
export function withoutFill(migration: Migration): CliProblem[] {
  const { changes } = migration;
  return changes
    .filter(({ change, field, part, to }) => {
      const added = change === "add" && field !== undefined && part === undefined;
      return added && (to as { readonly value?: { readonly default?: unknown } }).value?.default !== undefined;
    })
    .filter(
      (one) =>
        !changes.some(
          ({ collection, field, fill }) =>
            fill !== undefined && isSame(collection, one.collection) && isSame(field, one.field),
        ),
    )
    .map((one) => {
      const [collection = "", field = ""] = namesOf(migration, one);
      return {
        code: "migration.default_for_new_only",
        where: [`migrations/next.json: ${collection}: fields: ${field}`],
        message: `Only new records of ${collection} get the default of ${field}. Those that are there stay without a value.`,
        fix: "if they need one too, make the field required, and give a fill value with --answers.",
      };
    });
}
