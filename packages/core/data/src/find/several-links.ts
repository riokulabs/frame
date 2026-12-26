// What a field with several links gives in an answer: the IDs, a list of the records behind it, and one mark if there are
// others that somebody may not see (RFC 67 rules 27 to 33).
import type { Access, Principal } from "@unpublished/access";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import { type Session, type Table, whereOf } from "@unpublished/database";
import { type AnyCollection, collectionIn, type Field, type Model, nameIn, relationsOf } from "@unpublished/schema";

/** A field with several links, and the collection that has it. */
export interface LinkField {
  readonly holder: Ref;
  readonly field: Ref;
}
type SeveralLinks = Extract<Field, { readonly type: "relation"; readonly many: true }>;
export type Includable = ReturnType<typeof relationsOf>[number] & { readonly links?: LinkField };

const isSame = (one: Ref | undefined, other: Ref) => one?.owner === other.owner && one.id === other.id;
export const pointsToSeveral = (field: Field): field is SeveralLinks => field.type === "relation" && "many" in field;

/** Every relation that an answer can bring along, in both directions. Conditions and orders know only those to one record. */
export function includableIn(model: Model, collection: AnyCollection): readonly Includable[] {
  const holder: Ref = { owner: collection.owner, id: collection.id };
  const own = collection.fields.flatMap((field): Includable[] => {
    const ref: Ref = { owner: field.owner, id: field.id };
    return pointsToSeveral(field)
      ? [
          {
            ...{ name: nameIn(collection, field), part: { to: ref }, collection: field.target, isSingle: false },
            links: { holder, field: ref },
          },
        ]
      : [];
  });
  const others = collection.pointedAtBy.flatMap((from): Includable[] => {
    const other = collectionIn(model, from.collection);
    const field = other.fields.find((one) => isSame(one, from.field));
    return field !== undefined && pointsToSeveral(field)
      ? [
          {
            ...{ name: `${other.name}.${nameIn(other, field)}`, part: { from } },
            ...{ collection: from.collection, isSingle: false },
            links: { holder: from.collection, field: from.field },
          },
        ]
      : [];
  });
  return [...relationsOf(model, collection), ...own, ...others];
}

export function linkTableIn(tables: readonly Table[], { holder, field }: LinkField): Table {
  const found = tables.find(({ collection, links }) => isSame(links, field) && isSame(collection, holder));
  if (found === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  return found;
}

interface Where {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  /** Each of them has to be allowed. */
  readonly bearers: readonly Principal[];
}

/** Each link of these records, with what stands behind it only if everybody may read that. */
function linksOf(
  { build, workspaceId }: Session,
  { model, tables, access, bearers }: Where,
  links: LinkField,
  ids: readonly string[],
) {
  const field = collectionIn(model, links.holder).fields.find((one) => isSame(one, links.field));
  const to = field?.type === "relation" ? field.target : undefined;
  const target = to && tables.find(({ collection }) => isSame(collection, to));
  if (target === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  const rule = access.ruleOf(bearers, `${collectionIn(model, target.collection).name}.read`);
  const isReadable = whereOf({ tables, collection: target.collection, name: "t" }, rule.where, rule.params);
  return build
    .selectFrom(`${linkTableIn(tables, links).name} as links`)
    .leftJoin(`${target.name} as t`, (join) =>
      join.onRef("t.workspace_id", "=", "links.workspace_id").onRef("t.id", "=", "links.target").on(isReadable),
    )
    .where("links.workspace_id", "=", workspaceId)
    .where("links.record", "in", ids);
}

/** Those of the records that have a link to something that one of the readers may not see. Nobody hears how many. */
async function withHiddenLinks(session: Session, where: Where, links: LinkField, ids: readonly string[]) {
  const query = linksOf(session, where, links, ids).select("links.record").distinct().where("t.id", "is", null);
  const found = await session.rows(query, { record: "id" });
  return new Set(found.map(({ record }) => String(record)));
}

const marked = (record: FoundRecord, name: string): FoundRecord => ({
  ...record,
  moreHidden: [...(record.moreHidden ?? []), name],
});
const mayRead = (record: FoundRecord, name: string) => record.restricted?.includes(name) !== true;

/** In place of each field, the list that belongs to the record. `listsOf` is asked only for those whose field may be read. */
export async function withLists(
  session: Session,
  where: Where,
  { name, links, isOwn }: { readonly name: string; readonly links: LinkField; readonly isOwn: boolean },
  records: readonly FoundRecord[],
  listsOf: (ids: readonly string[]) => Promise<ReadonlyMap<unknown, Pick<Page, "records" | "more">>>,
): Promise<readonly FoundRecord[]> {
  const ids = records.filter((record) => mayRead(record, name)).map(({ id }) => id);
  if (ids.length === 0) {
    return records;
  }
  const lists = await listsOf(ids);
  // From the other side, nothing says that a record is missing.
  const hidden = isOwn ? await withHiddenLinks(session, where, links, ids) : new Set<string>();
  return records.map((record) => {
    if (!mayRead(record, name)) {
      return record;
    }
    const full = { ...record, [name]: lists.get(record.id) ?? { records: [], more: false } };
    return hidden.has(record.id) ? marked(full, name) : full;
  });
}

/** For the one record that somebody asked for: the IDs of all that they may see, in order. */
export async function withIds(
  session: Session,
  where: Where,
  { collection, fields }: { readonly collection: AnyCollection; readonly fields: readonly Field[] },
  record: FoundRecord,
): Promise<FoundRecord> {
  let full = record;
  for (const field of fields.filter(pointsToSeveral)) {
    const name = nameIn(collection, field);
    if (mayRead(record, name)) {
      const query = linksOf(session, where, { holder: collection, field }, [record.id]);
      const found = await session.rows(query.select(["links.target", "t.id as seen"]), { target: "id", seen: "id" });
      const seen = found.flatMap(({ seen: id }) => (id === null || id === undefined ? [] : [String(id)]));
      full = { ...full, [name]: seen.sort() };
      full = seen.length < found.length ? marked(full, name) : full;
    }
  }
  return full;
}

/** The names of those fields that an answer with several records does not have by itself. */
export const linkNames = (collection: AnyCollection): readonly string[] =>
  collection.fields.filter(pointsToSeveral).map((field) => nameIn(collection, field));
