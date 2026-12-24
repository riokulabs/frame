// The roles of the members of a workspace (RFC 38). So far they can only be read.
import type { Asker, Principal } from "@unpublished/access";
import type { Ref } from "@unpublished/contracts";
import { sessionOf } from "../run/run.ts";
import type { At, Save } from "../save/save.ts";
import { memberOf, principalsOf } from "./principals.ts";

export { type ListRoles, listRolesWith, type RolePage } from "./list.ts";

/** An error of the database stays as it is, and is never an empty answer. */
export interface RoleStore {
  principalsOf(at: At, asker: Asker): Promise<readonly Principal[]>;
  memberOf(at: At, user: string): Promise<string | undefined>;
}

export interface RoleChange {
  readonly kind: "give" | "take";
  readonly member: string;
  readonly role: string;
  /** Absent only for the first roles of a member that the operator adds (rule 25). */
  readonly by?: Asker;
}

export type RoleChangeAnswer =
  | { readonly ok: true /** False if it was so before (rule 17). */; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly code: "access.own_roles" | "access.not_held" | "access.last_owner";
      /** What whoever asks lacks to hold the role. Without a condition, and with nothing of other roles or members. */
      readonly missing?: readonly { readonly right: string; readonly fields?: readonly Ref[] }[];
    };

/** Rules 4 and 14 to 17, in a transaction that has begun. */
export type ChangeRole = (save: Save, change: RoleChange) => Promise<RoleChangeAnswer>;

export const roleStore: RoleStore = {
  principalsOf: async (at, asker) => principalsOf(sessionOf(at), asker),
  memberOf: async (at, user) => memberOf(sessionOf(at), user),
};
