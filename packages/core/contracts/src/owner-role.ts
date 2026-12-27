/**
 * The role that every app has. Whoever has it gives and takes the roles of others, and it opens no record. No file of an app
 * or a plugin can make a role with this name, because of its dot.
 */
export const ownerRole = "core.owner";

/** What to do about `owner` in an app that has no such role. Nothing for any other name. */
export const fixForOwner = (role: unknown): string | undefined =>
  role === "owner" ? `write "${ownerRole}" if you mean the role that every app has.` : undefined;

/** The same where a name says as what code runs. */
export const fixForCodeAsOwner = (role: unknown): string | undefined =>
  role === "owner" || role === ownerRole
    ? `take a role that the app defines in access/. "${ownerRole}" is for people alone: code that has it could give out roles.`
    : undefined;
