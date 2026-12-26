// The roles of the members of a workspace (RFC 38).
import type { Asker, Principal } from "@unpublished/access";
import { sessionOf } from "../run/run.ts";
import type { At } from "../save/save.ts";
import { type MemberWithRoles, memberOf, principalsOf } from "./principals.ts";

export {
  type ChangeRole,
  changeRoleWith,
  foundIn,
  holdsAll,
  mayLeave,
  type RoleChange,
  type RoleChangeAnswer,
} from "./change.ts";
export { type GivenRoles, giveMissingRoles, type MissingRoles } from "./give-missing.ts";
export { type ListRoles, listRolesWith, type RolePage } from "./list.ts";

/** An error of the database stays as it is, and is never an empty answer. */
export interface RoleStore {
  principalsOf(at: At, asker: Asker): Promise<readonly Principal[]>;
  memberOf(at: At, user: string): Promise<MemberWithRoles | undefined>;
}

export const roleStore: RoleStore = {
  principalsOf: async (at, asker) => principalsOf(sessionOf(at), asker),
  memberOf: async (at, user) => memberOf(sessionOf(at), user),
};
