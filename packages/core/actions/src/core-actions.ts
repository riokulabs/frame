// The actions of the framework itself (RFC 38 rule 11, RFC 39 rule 13). Each app has them, and no code of an app or a plugin takes part.
import type { CatalogAction } from "@unpublished/contracts";

const always = { required: true, nullable: false, notEmpty: false } as const;
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], calls: [], emits: [] };

/**
 * `low`, and without a target, so a grant for them has no condition. It says of no change: what stands in `changes` is locked
 * in step 9, and the number of the workspace has to be the first lock (RFC 38 rule 4).
 */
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

/** The token belongs to whoever asks. The secret is shown once, and nothing keeps it. */
const makeToken: CatalogAction = {
  ...{ name: "core.token.create", owner: "core", source: "code", version: 1, summary: "Make a token for yourself" },
  input: {
    name: { type: "string", settings: { max: 80 }, ...always, notEmpty: true },
    // Without a default, so that nobody gives away more than they meant to.
    scope: { type: "enum", settings: { options: ["everything", "read"] }, ...always },
    days: { type: "integer", settings: { min: 1, max: 365, default: 90 }, ...always, required: false },
  },
  output: {
    id: { type: "id", settings: {}, ...always },
    version: { type: "integer", settings: {}, ...always },
    scope: { type: "enum", settings: { options: ["everything", "read"] }, ...always },
    secret: { type: "string", settings: {}, ...always },
    endsAt: { type: "datetime", settings: {}, ...always },
  },
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing },
  ...{ permissions: ["core.token.create"], risk: "low" },
};

export const coreActions: readonly CatalogAction[] = [
  ofRole("give", "Give a role to a member"),
  ofRole("take", "Take a role from a member"),
  makeToken,
];

/** No hook and no `calls` names one, and it has no function of an author. */
export const isOfCore = ({ owner }: Pick<CatalogAction, "owner">): boolean => owner === "core";
