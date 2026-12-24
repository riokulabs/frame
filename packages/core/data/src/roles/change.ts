// Giving a role and taking it away (RFC 38 rules 4, 14 to 17 and 22).
import type { Access, Asker } from "@unpublished/access";
import type { Ref } from "@unpublished/contracts";
import { raiseAccess, type Session, stored } from "@unpublished/database";
import { changeMember, lockMember, ofCore, type Save } from "../save/save.ts";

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

type MissingFor = Access["missingFor"];
interface Found {
  readonly isActive: boolean;
  readonly roles: readonly string[];
}
type Refusal = Extract<RoleChangeAnswer, { readonly ok: false }>;

const owner = "owner";

/** After `part` and before `end` of the save. A no has changed nothing yet, but the caller has to undo the transaction. */
export const changeRoleWith =
  (missingFor: MissingFor): ChangeRole =>
  (save, change) => {
    const own = ofCore(save);
    const { session, head } = own;
    return own.during(async () => {
      const { kind, member, role, by } = change;
      // The same member as in the history. Their roles decide, so nobody may pass on somebody else.
      if (by?.kind !== "member" || by.member !== head.member) {
        throw new TypeError("Only a member who asks in person can give or take a role.");
      }
      // First of all, so what is read from here on stays so to the end: every change of roles waits for this.
      await raiseAccess(session);
      const locked = await lockMember(own, member, { also: "inactive" });
      if (locked === undefined) {
        // Nothing takes the row of a member away, and step 9 of the action has just read it.
        throw new TypeError("The member is not there. Whoever asks has to be able to read them first.");
      }
      const [giver, target] = [await foundIn(session, by.member), await foundIn(session, member)];
      const refusal = refusedBy(missingFor, change, by.member, giver, target);
      if (refusal !== undefined) {
        return refusal;
      }
      if (kind === "take" && role === owner && target.roles.includes(owner) && (await isLastOwner(session, member))) {
        return { ok: false, code: "access.last_owner" };
      }
      if (target.roles.includes(role) === (kind === "give")) {
        return { ok: true, changed: false };
      }
      const { build, workspaceId } = session;
      if (kind === "give") {
        const row = { workspace_id: workspaceId, member_id: member, role, given_by: by.member };
        await session.run(
          build.insertInto("sys_member_role").values({ ...row, given_at: stored("datetime", head.now) }),
        );
      } else {
        await session.run(
          build
            .deleteFrom("sys_member_role")
            .where("workspace_id", "=", workspaceId)
            .where("member_id", "=", member)
            .where("role", "=", role),
        );
      }
      await changeMember(own, locked, { field: "roles", [kind === "give" ? "added" : "removed"]: [role] });
      return { ok: true, changed: true };
    });
  };

/** Whatever lets a member stop to be active asks this first (rule 16), in the same transaction. */
export const mayLeave = (save: Save, member: string): Promise<boolean> => {
  const own = ofCore(save);
  return own.during(async () => {
    await raiseAccess(own.session);
    return !(await isLastOwner(own.session, member));
  });
};

/** Rules 14 and 15. */
function refusedBy(
  missingFor: MissingFor,
  { kind, member, role }: RoleChange,
  by: string,
  giver: Found,
  target: Found,
): Refusal | undefined {
  const isOwner = giver.isActive && giver.roles.includes(owner);
  if (isOwner) {
    return undefined;
  }
  if (by === member) {
    return { ok: false, code: "access.own_roles" };
  }
  if (!giver.isActive) {
    return { ok: false, code: "access.not_held" };
  }
  if (holdsAll(missingFor, giver.roles, kind === "take" ? target.roles : [role, ...target.roles])) {
    return undefined;
  }
  // Of the role that was asked for, and not of others that this member has: whoever asks may not see those.
  const missing = missingFor(giver.roles, role) ?? [];
  return { ok: false, code: "access.not_held", ...(missing.length === 0 ? {} : { missing }) };
}

/** For whoever is no owner. A role that is gone could come back, so nobody but an owner touches it. */
export const holdsAll = (missingFor: MissingFor, own: readonly string[], roles: readonly string[]): boolean =>
  roles.every((role) => missingFor(own, role)?.length === 0);

/** Without a lock of their row: no role changes while this transaction holds the number of the workspace. */
export async function foundIn({ build, workspaceId, rows }: Session, member: string): Promise<Found> {
  const query = build
    .selectFrom("sys_member as m")
    .leftJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", workspaceId),
    )
    .select(["m.state as state", "r.role as role"])
    .where("m.workspace_id", "=", workspaceId)
    .where("m.id", "=", member);
  const found = await rows(query, { state: "text", role: "text" });
  return { isActive: found[0]?.state === "active", roles: found.flatMap(({ role }) => role ?? []) };
}

/** Whether they are an owner, and no other active member is one. */
async function isLastOwner({ build, workspaceId, rows }: Session, member: string): Promise<boolean> {
  const query = build
    .selectFrom("sys_member as m")
    .innerJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", workspaceId),
    )
    .select("m.id as id")
    .where("m.workspace_id", "=", workspaceId)
    .where("m.state", "=", "active")
    .where("r.role", "=", owner)
    .orderBy("m.id")
    .limit(2);
  const owners = await rows(query, { id: "id" });
  return owners.length === 1 && owners[0]?.id === member;
}
