// What whoever deletes or restores a record needs besides the right to that. It follows from the model alone, not from whether
// something points to the record, so the answer tells nobody that there is something. The one exception is restoring after a
// release has changed `onDelete`: then only the trash knows what comes along.
import type { Principal } from "@unpublished/access";
import { whereOf } from "@unpublished/database";
import { type Collection, type Field, type Model, nameIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { type About, type Removing, tableIn } from "../save/save.ts";
import { relationsTo, type Taken } from "./reach.ts";

type Verb = "delete" | "restore";

interface Rights extends Pick<Removing, "model" | "access"> {
  readonly verb: Verb;
  readonly bearers: readonly Principal[];
  /** The author of the running action wrote this collection or this field under `writes`. */
  readonly isNamed: (name: string) => boolean;
}

/**
 * `found` are the collections of what really comes along. A release can have changed `onDelete` since these records were deleted,
 * so the model does not name all of them any more.
 */
export function checkReach(
  { model, access, catalog }: Pick<Removing, "model" | "access" | "catalog">,
  { collection, part, bearers }: Omit<About, "move">,
  verb: Verb = "delete",
  found: readonly Collection[] = [],
): void {
  const rights = { model, access, bearers, verb, isNamed: namedIn(catalog, part) };
  const along = new Set([...cascadeFrom(model, collection), ...found]);
  for (const one of along) {
    checkAlong(rights, one);
  }
  for (const one of along) {
    checkUsed(rights, one);
  }
  for (const one of new Set([collection, ...along])) {
    checkEmptied(rights, one);
  }
}

/** Whether the author of the running action wrote a collection or a field under `writes`. */
export const namedIn = (catalog: Removing["catalog"], part: About["part"]) => {
  const running = catalog.find(({ name }) => name === part.name);
  // The action of the model has its own collection there, and nobody wrote that: it says nothing about the other records.
  const writes = running?.source === "code" ? running.writes : [];
  return (name: string) => writes.includes(name);
};

/** Nobody has a grant to delete what is only added, and the records of a plugin are those of its author to protect. */
function checkAlong({ access, bearers, verb, isNamed }: Rights, { name, mode, owner }: Collection): void {
  const isAsked = mode !== "append-only" && owner === "app" && !isNamed(name);
  if (isAsked && access.ruleOf(bearers, `${name}.${verb}`).never) {
    throw denied(`This can ${verb} records of ${name} too, and you may not ${verb} these.`);
  }
}

/** A hold that goes along with its case could have kept a contract closed. */
function checkUsed({ access, bearers, verb, isNamed }: Rights, collection: Collection): void {
  const { name, fields } = collection;
  const isUsed = fields.some((field) => access.uses({ collection, field }, "from the other side"));
  const mayAll = () => access.wholly(bearers, `${name}.read`) && access.wholly(bearers, `${name}.${verb}`);
  if (isUsed && !isNamed(name) && !mayAll()) {
    throw denied(`Rights depend on the records of ${name}. This needs the right to read and to ${verb} all of them.`);
  }
}

/** An empty link can open a record, or close it. */
function checkEmptied({ model, access, bearers, isNamed }: Rights, to: Collection): void {
  for (const { from, field } of relationsTo(model, to)) {
    const name = `${from.name}.${nameIn(from, field)}`;
    if (field.onDelete === "unlink") {
      checkLink({ access, bearers, isNamed }, { from, field, name });
    }
  }
}

function checkLink(
  { access, bearers, isNamed }: Pick<Rights, "access" | "bearers" | "isNamed">,
  { from, field, name }: { readonly from: Collection; readonly field: Field; readonly name: string },
): void {
  const isUsed = access.uses({ collection: from, field });
  if (isUsed && !isNamed(from.name) && !isNamed(name) && !mayChangeAll(access, bearers, { from, field })) {
    throw denied(
      `Rights depend on ${name}. This needs the right to read all of ${from.name} and to change this field.`,
    );
  }
}

/** For a link that comes back, also if its relation has another `onDelete` by now. */
export const checkLinkBack = (
  { access, catalog }: Pick<Removing, "access" | "catalog">,
  { part, bearers }: Pick<About, "part" | "bearers">,
  { from, field }: { readonly from: Collection; readonly field: Field },
): void =>
  checkLink(
    { access, bearers, isNamed: namedIn(catalog, part) },
    { from, field, name: `${from.name}.${nameIn(from, field)}` },
  );

export const mayChangeAll = (
  access: Rights["access"],
  bearers: readonly Principal[],
  { from, field }: { readonly from: Collection; readonly field: Field },
) => access.wholly(bearers, `${from.name}.read`) && access.wholly(bearers, `${from.name}.update`, field);

const denied = (message: string) => new RaisedDataError("access.denied", message);

/** Every collection that a deletion can reach by `cascade`, and itself only if a relation leads back to it. */
function cascadeFrom(model: Model, collection: Collection): ReadonlySet<Collection> {
  const reached = new Set<Collection>();
  const open = [collection];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const { from, field } of relationsTo(model, next)) {
      if (field.onDelete === "cascade" && !reached.has(from)) {
        reached.add(from);
        open.push(from);
      }
    }
  }
  return reached;
}

/** One statement for each restriction on deleting, and not for each record. */
export async function checkRestrictions(
  { access, tables, session }: Removing,
  bearers: readonly Principal[],
  along: readonly Pick<Taken, "collection" | "id">[],
  verb: Verb = "delete",
): Promise<void> {
  for (const [collection, records] of Map.groupBy(along, (one) => one.collection)) {
    const { must, params } = access.ruleOf(bearers, `${collection.name}.${verb}`);
    const table = tableIn(tables, collection);
    const at = { tables, collection: table.collection, name: "t" };
    for (const { must: condition, message } of must) {
      const fitting = await session.rows(
        session.build
          .selectFrom(`${table.name} as t`)
          .select("t.id")
          .where("t.workspace_id", "=", session.workspaceId)
          .where(
            "t.id",
            "in",
            records.map(({ id }) => id),
          )
          .where(whereOf(at, condition, params)),
        { id: "id" },
      );
      if (fitting.length < records.length) {
        throw new RaisedDataError(
          "access.restricted",
          `A record of ${collection.name} would be ${verb}d too. ${message}`,
        );
      }
    }
  }
}
