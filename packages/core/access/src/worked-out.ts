// A new field that the code of a migration works out from others: whoever may read it, and not those, would see something of them.
import type { CheckedCondition } from "@unpublished/conditions";
import { type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, Model } from "@unpublished/schema";
import type { AccessProblem } from "./make-access.ts";
import type { ReadRestriction } from "./read-restriction.ts";
import type { ReadGrant } from "./read-rules.ts";
import type { NamedRole } from "./warnings.ts";

export interface WorkedOutField {
  readonly collection: Ref;
  readonly field: Ref;
  readonly from: readonly (Ref & {
    /** Before the migration. It can be gone. */
    readonly name: string;
  })[];
}
interface About {
  readonly model: Model;
  readonly roles: readonly NamedRole[];
  readonly restrictions: readonly ReadRestriction[];
}

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;
const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

/** One for each role and pair of fields, and one for each rule that compares a new field. */
export function widerFieldsOf(workedOut: readonly WorkedOutField[], { model, roles, restrictions }: About) {
  return workedOut.flatMap((one) => {
    const collection = model.collections.find((other) => isSame(other, one.collection));
    const field = collection?.fields.find((other) => isSame(other, one.field));
    if (collection === undefined || field === undefined) {
      return [];
    }
    const names = { collection: safeText(collection.name), field: safeText(field.name) };
    return [
      ...roles.flatMap((role) => widerFor(role, one, collection, names)),
      ...roles.flatMap((role) =>
        role.grants
          .filter((grant) => [grant.before, grant.after].some((rule) => rule !== undefined && compares(rule, one)))
          .map((grant) => comparing(`The role ${safeValue(role.name)}`, `${role.at}: ${grant.place}`, names)),
      ),
      ...restrictions
        .filter(({ must }) => compares(must, one))
        .map(({ right }) => comparing(`The restriction for ${safeValue(right)}`, "access/", names)),
    ];
  });
}
interface Names {
  readonly collection: string;
  readonly field: string;
}

function widerFor(role: NamedRole, one: WorkedOutField, collection: Collection, names: Names): AccessProblem[] {
  const reading = role.grants.filter(({ right }) => right === `${collection.name}.read`);
  const opening = reading.filter(({ fields }) => fields.has(keyOf(one.field)));
  const isOpenToo = (source: Ref, grant: ReadGrant) =>
    reading.some(
      (other) =>
        other.fields.has(keyOf(source)) &&
        (isAlways(other.before.condition) || isSameRule(other.before.condition, grant.before.condition)),
    );
  return one.from.flatMap((source) => {
    const grants = opening.filter((grant) => !isOpenToo(source, grant));
    if (grants.length === 0) {
      return [];
    }
    const isGone = !collection.fields.some((field) => isSame(field, source));
    const why = isGone
      ? `${safeText(source.name)}, which this migration removes. Nobody can say any more whether it could read that`
      : `${safeText(source.name)}, which it may not read for the same records`;
    return {
      code: "access.wider_field" as const,
      message: `${safeValue(role.name)} may read ${names.field} of ${names.collection}. The code of the migration works it out from ${why}.`,
      where: grants.map(({ place }) => `${role.at}: ${place}`),
      fix: `if this is not meant, leave ${names.field} out of what the role may read.`,
    };
  });
}

const comparing = (who: string, at: string, { collection, field }: Names): AccessProblem => ({
  code: "access.wider_field",
  message: `${who} compares ${field} of ${collection}, and the code of the migration works that out. So the code decides who may do what.`,
  where: [at],
  fix: "look that the code gives the right value for each old record.",
});

/** Both were read in the same way, so their parts stand in the same order. Another order of the author counts as another rule. */
const isSameRule = (one: CheckedCondition, other: CheckedCondition) => JSON.stringify(one) === JSON.stringify(other);
const isAlways = (condition: CheckedCondition) => "and" in condition && condition.and.length === 0;

/** Wherever it stands in the condition, also behind a relation. The ID of a field belongs to one collection alone. */
const compares = ({ condition }: { readonly condition: CheckedCondition }, { field }: WorkedOutField): boolean =>
  holds(condition, field);
function holds(value: unknown, field: Ref): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { owner, id } = value as Partial<Ref>;
  return (owner === field.owner && id === field.id) || Object.values(value).some((one) => holds(one, field));
}
