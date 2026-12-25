// Adds a member to a workspace (RFC 35 rules 32 and 33, RFC 50 rule 5). Only the operator's own code and the kit for
// tests call it.
import { writeAddedMember } from "@unpublished/data";
import { type Database, newIdAt, writeMember } from "@unpublished/database";
import { checkValue, coreMember } from "@unpublished/schema";

export interface AddMember {
  readonly roles: readonly string[];
  /** The names of the roles that the app has. `owner` is always one of them. */
  readonly known: readonly string[];
  /** The ID of a user. Absent: a member with whom nobody signs in. */
  readonly user?: string;
  /** How they are called in this workspace. Absent: a member without a name. */
  readonly name?: string;
  /** The ID that a new member gets. Another one in the answer is that of an earlier member. Absent: a new one. */
  readonly id?: string;
  /** Only for the kit for tests: the ID of the entry in the history. Absent: a new one. */
  readonly commit?: string;
  /** The same for the time. Absent: that of the database, which the new IDs have too. */
  readonly now?: Date;
}

export class MemberError extends Error {
  readonly code = "input.invalid";
  /** The one that is wrong. */
  readonly role?: string;

  constructor(message: string, role?: string) {
    super(message);
    this.name = "MemberError";
    if (role !== undefined) {
      this.role = role;
    }
  }
}

const [nameField] = coreMember.fields;

/**
 * All at once or not at all. It gives the ID of the member. When the user is a member already, it is the ID of that one,
 * and nothing changes: no role is added by this. A new member stands in the history (RFC 38 rule 25).
 */
export async function addMember(
  database: Database,
  workspaceId: string,
  { roles, known, user, name, id, commit, now }: AddMember,
): Promise<string> {
  // First, and also for somebody who is a member already: a mistyped role never looks like success.
  const wrong = roles.find((role) => !isRole(role, known));
  if (wrong !== undefined) {
    throw new MemberError(`${JSON.stringify(wrong)} is no role that a member can have in this app.`, wrong);
  }
  if (user !== undefined && !checkValue({ type: "id" }, user).ok) {
    // The value itself stays out: it may be the address of a person.
    throw new MemberError("Expected as the user: the ID of one, in small letters.");
  }
  const fits = name === undefined ? undefined : checkValue(nameField, name);
  if (fits?.ok === false) {
    // Not the name itself, because it is personal.
    throw new MemberError(`Expected as the name: ${fits.faults[0]}.`);
  }
  return database.transaction(workspaceId, async (session) => {
    const moment = now ?? new Date(await session.now());
    const member = {
      ...{ id: id ?? newIdAt(moment), roles: [...new Set(roles)], now: moment.toISOString() },
      ...(user === undefined ? {} : { user }),
      ...(name === undefined ? {} : { name }),
    };
    const written = await writeMember(session, member);
    if (written.isNew) {
      await writeAddedMember(session, { ...member, commit: commit ?? newIdAt(moment) });
    }
    return written.id;
  });
}

/** `public` is for those who are not signed in (RFC 38 rule 2). */
const isRole = (role: string, known: readonly string[]) =>
  role === "owner" || (role !== "public" && known.includes(role));
