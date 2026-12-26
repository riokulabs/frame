// The actions of the framework itself (RFC 38 rule 11, RFC 39 rule 13). Each app has them, and no code of an app or a plugin takes part.
import type { CatalogAction, CatalogField } from "@unpublished/contracts";

const always = { required: true, nullable: false, notEmpty: false } as const;
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], calls: [], emits: [], rounds: {} };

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

const scope: CatalogField = { type: "enum", settings: { options: ["everything", "read"] }, ...always };
/** An ID without a collection: a token is no record, so nothing looks it up before the action. */
const id: CatalogField = { type: "id", settings: {}, ...always };
/** The secret is shown once, and nothing keeps it. */
const madeToken: CatalogAction["output"] = {
  id,
  version: { type: "integer", settings: {}, ...always },
  scope,
  // `fwt_` and 107 characters (RFC 39 rule 1).
  secret: { type: "string", settings: { max: 111 }, ...always },
  endsAt: { type: "datetime", settings: {}, ...always },
};

/** The token belongs to whoever asks. */
const makeToken: CatalogAction = {
  ...{ name: "core.token.create", owner: "core", source: "code", version: 1, summary: "Make a token for yourself" },
  input: {
    name: { type: "string", settings: { max: 80 }, ...always, notEmpty: true },
    // Without a default, so that nobody gives away more than they meant to.
    scope,
    days: { type: "integer", settings: { min: 1, max: 365, default: 90 }, ...always, required: false },
  },
  output: madeToken,
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing },
  ...{ permissions: ["core.token.create"], risk: "low" },
};

/** Only for a token of one's own, so there is no right for it, and no grant can name it (RFC 39 rule 29). */
const replaceToken: CatalogAction = {
  ...{ name: "core.token.replace", owner: "core", source: "code", version: 1, summary: "Give your token a new secret" },
  input: {
    token: id,
    oldDays: { type: "integer", settings: { min: 0, max: 7, default: 7 }, ...always, required: false },
  },
  output: { ...madeToken, oldEndsAt: { type: "datetime", settings: {}, ...always } },
  ...{ takesVersion: true, systemWorkspaceOnly: false, ...nothing, permissions: [], risk: "low" },
};

/** The right is for the token of somebody else (RFC 39 rule 21). */
const stopToken: CatalogAction = {
  ...{ name: "core.token.stop", owner: "core", source: "code", version: 1, summary: "Stop a token for good" },
  ...{ input: { token: id }, output: {}, takesVersion: false, systemWorkspaceOnly: false, ...nothing },
  ...{ permissions: ["core.token.stop"], risk: "low" },
};

export const coreActions: readonly CatalogAction[] = [
  ofRole("give", "Give a role to a member"),
  ofRole("take", "Take a role from a member"),
  ...[makeToken, replaceToken, stopToken],
];

/** No hook and no `calls` names one, and it has no function of an author. */
export const isOfCore = ({ owner }: Pick<CatalogAction, "owner">): boolean => owner === "core";
