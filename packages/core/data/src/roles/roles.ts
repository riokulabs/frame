// The roles of the members of a workspace (RFC 38). So far they can only be read.
import type { Asker, Principal } from "@unpublished/access";
import type { Session } from "@unpublished/database";
import type { At } from "../save/save.ts";
import { memberOf, principalsOf } from "./principals.ts";

/** An error of the database stays as it is, and is never an empty answer. */
export interface RoleStore {
  principalsOf(at: At, asker: Asker): Promise<readonly Principal[]>;
  memberOf(at: At, user: string): Promise<string | undefined>;
}

/** `sessionOf` gives the session of a place, and refuses one that it does not know. */
export function makeRoleStore(sessionOf: (at: At) => Session): RoleStore {
  return {
    principalsOf: async (at, asker) => principalsOf(sessionOf(at), asker),
    memberOf: async (at, user) => memberOf(sessionOf(at), user),
  };
}
