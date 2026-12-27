// The roles of the members of a workspace (RFC 38).
import type { Asker, Principal } from "@unpublished/access";
import { sessionOf } from "../run/run.ts";
import type { At } from "../save/save.ts";
import { type MemberWithRoles, memberOf, membersOf, principalsOf, principalsOfEach } from "./principals.ts";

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
  /** The same for up to 200, in their order. */
  principalsOfEach(at: At, askers: readonly Asker[]): Promise<readonly (readonly Principal[])[]>;
  memberOf(at: At, user: string): Promise<MemberWithRoles | undefined>;
  /** The same for up to 200, by the user. */
  membersOf(at: At, users: readonly string[]): Promise<ReadonlyMap<string, MemberWithRoles>>;
}

export const roleStore: RoleStore = {
  principalsOf: async (at, asker) => principalsOf(sessionOf(at), asker),
  principalsOfEach: async (at, askers) => principalsOfEach(sessionOf(at), askers),
  memberOf: async (at, user) => memberOf(sessionOf(at), user),
  membersOf: async (at, users) => membersOf(sessionOf(at), users),
};
