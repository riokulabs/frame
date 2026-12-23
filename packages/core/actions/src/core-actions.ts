// The actions of the framework itself (RFC 38 rule 11). Each app has them, and no code of an app or a plugin takes part.
import type { CatalogAction } from "@unpublished/contracts";

const always = { required: true, nullable: false, notEmpty: false } as const;
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], calls: [], emits: [] };

/** `low`, and without a target, so a grant for them has no condition. */
const ofRole = (verb: "give" | "take", summary: string): CatalogAction => ({
  ...{ name: `core.role.${verb}`, owner: "core", source: "code", version: 1, summary },
  input: {
    member: { type: "id", settings: { collection: "core.member" }, ...always },
    // As long as the name of a role can be in the table of the roles.
    role: { type: "string", settings: { max: 40 }, ...always, notEmpty: true },
  },
  output: { changed: { type: "boolean", settings: {}, ...always } },
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing },
  ...{ permissions: [`core.role.${verb}`], risk: "low" },
});

export const coreActions: readonly CatalogAction[] = [
  ofRole("give", "Give a role to a member"),
  ofRole("take", "Take a role from a member"),
];

/** No hook and no `calls` names one, and it has no function of an author. */
export const isOfCore = ({ owner }: Pick<CatalogAction, "owner">): boolean => owner === "core";
