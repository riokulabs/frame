// Whoever signs in and was never a member becomes one, if the operator named a role for that (RFC 45 rules 42 to 50).
import { writeAddedMember } from "@unpublished/data";
import { type AccountRows, newIdAt, writeMember } from "@unpublished/database";
import { WorkspaceError } from "../find.ts";

export interface ComingIn {
  /** `core.signUpRole`: the only role that they get. */
  readonly role: string;
  /** The one company of the app. Nobody can say into which of many a stranger belongs. */
  readonly workspace: () => Promise<string | undefined>;
}

/**
 * In the transaction that saves the sign-in, behind the rows of accounts. If it fails, there is no sign-in either, and the
 * link still counts. Somebody with a row stays as they are, whatever its state: nobody who was suspended or removed gets
 * in again by this.
 */
export async function comeIn(
  rows: Pick<AccountRows, "inWorkspace">,
  user: string,
  comingIn: ComingIn | undefined,
): Promise<void> {
  if (comingIn === undefined) {
    return;
  }
  const workspaceId = await comingIn.workspace();
  if (workspaceId === undefined) {
    throw new WorkspaceError(undefined);
  }
  await rows.inWorkspace(workspaceId, async (session) => {
    const moment = new Date(await session.now());
    const member = { id: newIdAt(moment), roles: [comingIn.role], now: moment.toISOString() };
    const { isNew } = await writeMember(session, { ...member, user });
    if (!isNew) {
      return;
    }
    // Only for somebody new: whoever is a member already signs in as before. What was written is undone.
    const own = session.build.selectFrom("sys_workspace").select("state").where("workspace_id", "=", workspaceId);
    const [workspace] = await session.rows(own, { state: "text" });
    if (workspace?.state !== "active") {
      throw new WorkspaceError(undefined);
    }
    await writeAddedMember(session, { ...member, commit: newIdAt(moment), cause: "sign_up" });
  });
}
