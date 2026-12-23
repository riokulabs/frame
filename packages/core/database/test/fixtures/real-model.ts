// Models as merging gives them, so that a migration with one of them can be read again.
import type { Json } from "@unpublished/contracts";
import { type Collection, type Field, hashOf, type Model, plainForm, type Ref } from "@unpublished/schema";
import { collection } from "./helpdesk-model.ts";

/** A name such as `csat.survey` has the plural `surveys`. */
export const realCollection = (ref: Ref, name: string, fields: Field[], rest: Partial<Collection> = {}): Collection =>
  collection(ref, name, fields, {
    ...{ plural: `${name.replace(/^.*\./, "")}s`, extendable: rest.mode !== "append-only" },
    ...rest,
  });

/** Sorted by name, with what points to each collection, and the right hash. */
export function realModel(...given: Collection[]): Model {
  const sorted = given.toSorted((a, b) => (a.name < b.name ? -1 : 1));
  const pointersTo = ({ owner, id }: Ref) =>
    sorted.flatMap((one) =>
      one.fields
        .filter((field) => field.type === "relation" && field.target.owner === owner && field.target.id === id)
        .map((field) => ({
          collection: { owner: one.owner, id: one.id },
          field: { owner: field.owner, id: field.id },
        })),
    );
  const member = { owner: "core", id: "col_member", name: "core.member", scope: "workspace" } as const;
  const content = {
    format: 1,
    collections: sorted.map((one) => ({ ...one, pointedAtBy: pointersTo(one) })),
    core: [{ ...member, pointedAtBy: pointersTo(member) }],
  } as const;
  return { ...content, hash: hashOf(plainForm(content as unknown as Json)) };
}
