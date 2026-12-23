// An app with a few collections and actions, and a short way to check its rules. The names of the files say in which
// order they stand. Nothing here comes from a schema file, because none can add a field to somebody else's collection yet.
import { type Access, type AccessProblem, makeAccess, type Principal } from "@unpublished/access";
import type { Item, Loaded } from "@unpublished/conditions";
import { type CatalogAction, defineRole } from "@unpublished/contracts";
import type { Collection, Field, Model } from "@unpublished/schema";

export const text = (name: string, owner = "app"): Field => ({
  ...{ owner, id: `fld_${name}`, name, type: "string", required: false, unique: false, max: 200 },
});
export const link = (name: string, target: string, owner = "app"): Field => ({
  ...{ owner, id: `fld_${name}`, name, type: "relation", required: false, unique: false },
  ...{
    target: { owner: target === "member" ? "core" : "app", id: `col_${target}` },
    global: false,
    onDelete: "restrict",
  },
});
export const collection = (name: string, fields: readonly Field[], owner = "app"): Collection => ({
  ...{ owner, id: `col_${name.split(".").at(-1)}`, name, plural: `${name}s`, scope: "workspace", mode: "normal" },
  ...{ extendable: true, fields, indexes: [], pointedAtBy: [] },
});
export const pointing = (from: string, field: string) => ({
  collection: { owner: "app", id: `col_${from}` },
  field: { owner: "app", id: `fld_${field}` },
});

/** A field that somebody else added has the key of its owner in front, as merging puts it there (RFC 49 rule 8). */
export const added = (field: Field): Field => ({ ...field, name: `${field.owner}_${field.name}` });

export const ticketFields: readonly Field[] = [
  text("title"),
  text("billingNotes"),
  link("team", "team"),
  link("lead", "member"),
  added(text("skip", "csat")),
];
export const modelWith = (fields: readonly Field[] = ticketFields): Model => ({
  ...{ format: 1, hash: "a" },
  collections: [
    { ...collection("ticket", fields), pointedAtBy: [pointing("task", "ticket")] },
    { ...collection("team", [text("name")]), pointedAtBy: [pointing("ticket", "team")] },
    collection("task", [link("ticket", "ticket"), text("state")]),
    collection("csat.survey", [text("answer", "csat"), added(text("note"))], "csat"),
  ],
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
});

export const action = (name: string, source: CatalogAction["source"], target?: string): CatalogAction => ({
  ...{ name, owner: "app", source, version: 1, summary: "Does it", output: {}, risk: "low" },
  ...{ takesVersion: false, systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [] },
  ...{ restores: [], calls: [], emits: [], permissions: [name] },
  ...(target === undefined
    ? { input: {} }
    : {
        target: "id",
        input: {
          id: { type: "id", settings: { collection: target }, required: true, nullable: false, notEmpty: false },
        },
      }),
});
export const catalog: readonly CatalogAction[] = [
  action("ticket.create", "collection"),
  action("ticket.update", "collection", "ticket"),
  action("ticket.delete", "collection", "ticket"),
  action("ticket.restore", "collection", "ticket"),
  action("ticket.close", "transition", "ticket"),
  action("ticket.reply", "code", "ticket"),
  action("report.send", "code"),
  action("report.create", "code", "ticket"),
];

type Options = Parameters<typeof makeAccess>[0];
/** Each value is an export of a file, by the name of the file and that of the export: "a.ts agent". */
export const check = (values: Readonly<Record<string, unknown>>, more: Partial<Options> = {}) =>
  makeAccess({
    ...{ model: modelWith(), catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(values).map(([at, value]) => {
      const [file = "", name = ""] = at.split(" ");
      return { file: `access/${file}`, name, value };
    }),
    ...more,
  });
export const problemsOf = (outcome: ReturnType<typeof makeAccess>): readonly AccessProblem[] =>
  outcome.ok ? [] : outcome.problems;

const id = (last: string) => `0197f0c2-0000-7000-8000-0000000000${last}`;
/** The IDs of two members and two teams. */
export const ids = { ana: id("a1"), ben: id("b1"), red: id("0c"), blue: id("0b") };
const member =
  (who: string) =>
  (...roles: string[]): Principal => ({ kind: "member", member: who, roles });
export const ana = member(ids.ana);
export const ben = member(ids.ben);

/** The rules of an app, by the name of each role its grants. */
export function accessOf(roles: Readonly<Record<string, readonly unknown[]>>): Access {
  const outcome = check(
    Object.fromEntries(
      Object.entries(roles).map(([name, grants]) => [`a.ts ${name}`, defineRole(name, { grants: grants as never })]),
    ),
  );
  if (!outcome.ok) {
    throw new Error(JSON.stringify(outcome.problems));
  }
  return outcome.access;
}

/** A ticket, by the name of each field. One that is not named is empty. */
export const ticket = (values: Readonly<Record<string, Item>> = {}): Loaded => ({
  value: (field) => ("id" in field ? (values[field.id.replace("fld_", "")] ?? null) : null),
  has: () => {
    throw new RangeError("not here");
  },
});
