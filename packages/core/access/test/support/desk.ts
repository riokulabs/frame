// An app with a few collections and actions, and a short way to check its rules. The names of the files say in which
// order they stand. Nothing here comes from a schema file, because none can add a field to somebody else's collection yet.
import { type AccessProblem, makeAccess } from "@unpublished/access";
import type { CatalogAction } from "@unpublished/contracts";
import type { Collection, Field, Model } from "@unpublished/schema";

const text = (name: string, owner = "app"): Field => ({
  ...{ owner, id: `fld_${name}`, name, type: "string", required: false, unique: false, max: 200 },
});
const link = (name: string, target: string, owner = "app"): Field => ({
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
const pointing = (from: string, field: string) => ({
  collection: { owner: "app", id: `col_${from}` },
  field: { owner: "app", id: `fld_${field}` },
});

export const ticketFields: readonly Field[] = [
  text("title"),
  text("billingNotes"),
  link("team", "team"),
  link("lead", "member"),
  text("skip", "csat"),
];
export const modelWith = (fields: readonly Field[] = ticketFields): Model => ({
  ...{ format: 1, hash: "a" },
  collections: [
    { ...collection("ticket", fields), pointedAtBy: [pointing("task", "ticket")] },
    { ...collection("team", [text("name")]), pointedAtBy: [pointing("ticket", "team")] },
    collection("task", [link("ticket", "ticket"), text("state")]),
    collection("csat.survey", [text("answer", "csat"), text("note")], "csat"),
  ],
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
});

const action = (name: string, source: CatalogAction["source"], target?: string): CatalogAction => ({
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
    ...{ model: modelWith(), catalog, plugins: [], shown: () => ({ and: [] }) },
    own: Object.entries(values).map(([at, value]) => {
      const [file = "", name = ""] = at.split(" ");
      return { file: `access/${file}`, name, value };
    }),
    ...more,
  });
export const problemsOf = (outcome: ReturnType<typeof makeAccess>): readonly AccessProblem[] =>
  outcome.ok ? [] : outcome.problems;
