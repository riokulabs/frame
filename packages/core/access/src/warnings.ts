// What is allowed but most likely not meant: a child that shows more than its parent, and a role that cannot create what
// it may or fill in a relation (RFC 22 rules 24 to 26 and 55).
import type { CheckedCondition } from "@unpublished/conditions";
import { type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, Field, Model } from "@unpublished/schema";
import { isReadableParam } from "./expand.ts";
import type { AccessProblem } from "./make-access.ts";
import type { ReadGrant } from "./read-rules.ts";

/** One role with what it says. */
export interface NamedRole {
  readonly name: string;
  /** Its file and export, or the manifest of its plugin. */
  readonly at: string;
  readonly isOfPlugin: boolean;
  readonly grants: readonly ReadGrant[];
}
interface About {
  readonly model: Model;
  readonly roles: readonly NamedRole[];
  /** The rights for which a restriction exists. */
  readonly restricted: ReadonlySet<string>;
}

/** In the order of the roles, then of the collections and fields in the model. */
export function warningsOf({ model, roles, restricted }: About): AccessProblem[] {
  // Nearly every record has a member, so a warning about each would hide the ones that count.
  const everyCollection = [...model.collections, ...model.core];
  const named = everyCollection.filter(({ name }) => name !== "core.member");
  const parentOf = ({ owner, id }: Ref) => named.find((one) => one.owner === owner && one.id === id);
  return roles.flatMap((role) =>
    model.collections.flatMap((collection) => {
      const grantsFor = (name: string) => role.grants.filter(({ right }) => right === name);
      const reading = grantsFor(`${collection.name}.read`);
      const wide = collection.fields.flatMap((field) => {
        const parent = field.type === "relation" && isRequired(field) ? parentOf(field.target) : undefined;
        const right = `${parent?.name}.read`;
        const isOpen = !restricted.has(right) && grantsFor(right).some(({ before }) => isAlways(before.condition));
        const grants =
          parent === undefined || isOpen ? [] : reading.filter((one) => !asks(one.before.condition, field));
        return parent === undefined || grants.length === 0
          ? []
          : [wideChild(role, { collection, field, parent: parent.name, grants })];
      });
      const writing = ["create", "update"].flatMap((verb) => grantsFor(`${collection.name}.${verb}`));
      return [
        ...wide,
        ...cannotCreate(role, collection, grantsFor(`${collection.name}.create`)),
        ...cannotLink(role, collection, writing, everyCollection),
      ];
    }),
  );
}

const isRequired = (field: Field) => "required" in field && field.required;
const isAlways = (condition: CheckedCondition) => "and" in condition && condition.and.length === 0;
const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;
/** Whether nothing fits unless the record behind this field can be read. */
function asks(condition: CheckedCondition, relation: Ref): boolean {
  if ("and" in condition) {
    return condition.and.some((one) => asks(one, relation));
  }
  return "field" in condition && isReadableParam(condition.value) && "id" in condition.field
    ? isSame(condition.field, relation)
    : false;
}

interface Wide {
  readonly collection: Collection;
  readonly field: Field;
  readonly parent: string;
  readonly grants: readonly ReadGrant[];
}
function wideChild(role: NamedRole, { collection, field, parent, grants }: Wide): AccessProblem {
  const [child, relation] = [safeText(collection.name), safeText(field.name)];
  // The key of a plugin can have a hyphen, and then the name cannot stand behind a dot.
  const asked = field.name.includes("-") ? `field(record, ${safeValue(field.name)})` : `record.${relation}`;
  return {
    code: "access.wide_child",
    message: `${safeValue(role.name)} can read a ${child} whose ${relation} it may not read: a record of ${safeText(parent)}.`,
    where: placesOf(role, grants),
    fix: role.isOfPlugin
      ? `check that the plugin needs this. A manifest cannot ask whether the ${relation} is readable.`
      : `add \`${asked}.isReadable()\` to the condition, with \`and\` if there is one already.`,
  };
}

function cannotCreate(role: NamedRole, collection: Collection, grants: readonly ReadGrant[]): AccessProblem[] {
  const missing = collection.fields.filter(
    (field) =>
      isRequired(field) &&
      !("default" in field && field.default !== undefined) &&
      !grants.some(({ fields }) => fields.has(`${field.owner}.${field.id}`)),
  );
  if (grants.length === 0 || missing.length === 0) {
    return [];
  }
  const names = missing.map((field) => safeText(field.name)).join(", ");
  const message = `${safeValue(role.name)} may create a ${safeText(collection.name)}, but may not give what each one needs: ${names}.`;
  const fix = "name each of them in `fields` of one grant, or give it a default in the schema.";
  return [{ code: "access.cannot_create", message, where: placesOf(role, grants), fix }];
}

/** Whoever fills in a relation has to be allowed to read what it leads to, or hears that there is no such record. */
function cannotLink(
  role: NamedRole,
  collection: Collection,
  writing: readonly ReadGrant[],
  collections: readonly Pick<Collection, "owner" | "id" | "name">[],
): AccessProblem[] {
  return collection.fields.flatMap((field) => {
    const target = "target" in field ? collections.find((one) => isSame(one, field.target)) : undefined;
    const grants = writing.filter(({ fields }) => fields.has(`${field.owner}.${field.id}`));
    if (
      target === undefined ||
      grants.length === 0 ||
      role.grants.some(({ right }) => right === `${target.name}.read`)
    ) {
      return [];
    }
    const [relation, right] = [safeText(field.name), safeValue(`${target.name}.read`)];
    const names = target.name === "core.member" ? ', { fields: ["name"] }' : "";
    return {
      code: "access.cannot_link" as const,
      message: `${safeValue(role.name)} may fill in the ${relation} of a ${safeText(collection.name)}, but may read no record of ${safeText(target.name)}. So whoever tries it hears that there is no such record.`,
      where: placesOf(role, grants),
      fix: role.isOfPlugin
        ? `ask for ${right} in the manifest too, or leave ${relation} out of \`fields\`.`
        : `add \`allow(${right}${names})\`, or leave ${relation} out of \`fields\`.`,
    };
  });
}

const placesOf = ({ at }: NamedRole, grants: readonly ReadGrant[]) => grants.map(({ place }) => `${at}: ${place}`);
