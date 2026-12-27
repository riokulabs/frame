// Collections for a test, written shortly. They need no database.
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";

const app = (id: string) => ({ owner: "app", id });
/** That of a plugin has the name of the plugin before its own. */
const refOf = (name: string) => {
  const [owner = "", own] = name.split(".");
  return own === undefined ? app(`col_${owner}`) : { owner, id: `col_${own}` };
};
const base = (name: string) => ({ ...app(`fld_${name}`), name, unique: false });
export const text = (name: string): Field => ({ ...base(name), type: "string", max: 20, required: false });
export const link = (name: string, target: string, onDelete: "restrict" | "unlink" | "cascade", required = false) =>
  ({ ...base(name), type: "relation", target: app(`col_${target}`), global: false, onDelete, required }) as Field;
/** A field with several links. */
export const links = (name: string, target: string, onDelete: "restrict" | "unlink"): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "relation", many: true, target: app(`col_${target}`) },
  ...{ global: false, onDelete },
});
/** One of the states locks a record. */
export const state = (name: string): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "state", initial: app("st_open"), transitions: [] },
  states: [
    { id: "st_open", name: "open", category: "new", effects: [] },
    { id: "st_shut", name: "shut", category: "done", effects: ["locked"] },
  ],
});

/** By the name of the collection. The ones that nobody can change are append-only. */
export function modelOf(all: Readonly<Record<string, readonly Field[]>>, fixed: readonly string[] = []): Model {
  const collections = Object.entries(all).map(
    ([name, fields]): Collection => ({
      ...{ ...refOf(name), name, plural: `${name}s`, scope: "workspace", extendable: true, fields, indexes: [] },
      mode: fixed.includes(name) ? "append-only" : "normal",
      pointedAtBy: Object.entries(all).flatMap(([from, others]) =>
        others
          .filter((field) => field.type === "relation" && field.target.id === `col_${name}`)
          .map(({ id }) => ({ collection: refOf(from), field: app(id) })),
      ),
    }),
  );
  return { format: 1, hash: `sha256:${"0".repeat(64)}`, collections, core: [coreMember] };
}
