// Stopping a token (RFC 39 rules 20 to 22, 28 and 35).

import type { Access, Asker } from "@unpublished/access";
import { ownerRole } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { RaisedDataError } from "../error.ts";
import { foundIn, holdsAll } from "../roles/roles.ts";
import { changeMember, lockMember, ofCore, type Save } from "../save/save.ts";

/**
 * After `part` and before `end` of the save. It tests itself who may do it, because only here is it known whose token it is.
 * What it throws has changed nothing yet, but the caller has to undo the transaction.
 */
export type StopToken = (save: Save, by: Asker, token: string) => Promise<void>;

const right = "core.token.stop";
/** Word for word the same for a token that nobody has, one of another workspace, and one that they may not stop. */
const notFound = () => new RaisedDataError("data.not_found", "There is no such token.", ["token"]);

export const stopTokenWith =
  ({ ruleOf, missingFor }: Pick<Access, "ruleOf" | "missingFor">): StopToken =>
  (save, by, token) => {
    const own = ofCore(save);
    const { session, head } = own;
    return own.during(async () => {
      // The same member as in the history. Their roles decide, so nobody may pass on somebody else.
      if (by.kind !== "member" || by.member !== head.member) {
        throw new TypeError("Only a member who asks in person can stop a token.");
      }
      const [asking, found] = [await foundIn(session, by.member), await ownerOf(session, token)];
      const roles = asking.isActive ? asking.roles : [];
      const isOwn = found?.member === by.member;
      if (found === undefined || (!isOwn && ruleOf([{ kind: "member", member: by.member, roles }], right).never)) {
        throw notFound();
      }
      if (!asking.isActive) {
        throw new RaisedDataError("access.denied", "You may not do this."); // Suspended since the request began.
      }
      const member = await lockMember(own, found.member, { also: "inactive" });
      if (member === undefined) {
        throw new TypeError("The member of a token is not there.");
      }
      // Only after the lock: whoever gives this member a role needs it too, so their roles stay as they are to the end.
      const target = await foundIn(session, member.id);
      if (!isOwn && !roles.includes(ownerRole) && !holdsAll(missingFor, roles, target.roles)) {
        throw new RaisedDataError(
          "access.not_held",
          "You can only stop the tokens of members all of whose roles you have.",
        );
      }
      if (await mark(session, token, by.member)) {
        await changeMember(own, member, { field: "tokens", removed: [{ id: token, name: found.name }] });
      }
    });
  };

/** Neither the member nor the name of a token ever changes. */
async function ownerOf({ build, workspaceId, rows }: Session, token: string) {
  const query = build
    .selectFrom("sys_token")
    .select(["member_id", "name"])
    .where("workspace_id", "=", workspaceId)
    .where("id", "=", token);
  const [found] = await rows(query, { member_id: "id", name: "text" });
  return found && { member: String(found.member_id), name: String(found.name) };
}

/** False if it was stopped before. Then it stays as it is. */
async function mark(session: Session, token: string, by: string): Promise<boolean> {
  const { build, workspaceId } = session;
  const now = await session.now();
  const update = build
    .updateTable("sys_token")
    .set(({ eb }) => ({ version: eb("version", "+", 1), stopped_at: stored("datetime", now), stopped_by: by }))
    .where("workspace_id", "=", workspaceId)
    .where("id", "=", token)
    .where("stopped_at", "is", null);
  return (await session.run(update)) > 0;
}
