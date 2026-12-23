// Adds a member to a workspace (RFC 35 rules 32 and 33). Only the operator's own code and the kit for tests call it.
import { randomUUIDv7 } from "node:crypto";
import { type Database, writeMember } from "@unpublished/database";
import { checkValue } from "@unpublished/schema";

export interface AddMember {
  readonly roles: readonly string[];
  /** The names of the roles that the app has. `owner` is always one of them. */
  readonly known: readonly string[];
  /** The ID of a user. Absent: a member with whom nobody signs in. */
  readonly user?: string;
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

/**
 * All at once or not at all. It gives the ID of the member. When the user is a member already, it is the ID of that one,
 * and nothing changes: no role is added by this.
 */
export async function addMember(
  database: Database,
  workspaceId: string,
  { roles, known, user }: AddMember,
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
  const member = {
    ...{ id: randomUUIDv7(), roles: [...new Set(roles)], now: new Date().toISOString() },
    ...(user === undefined ? {} : { user }),
  };
  return database.transaction(workspaceId, (session) => writeMember(session, member));
}

/** `public` is for those who are not signed in (RFC 38 rule 2). */
const isRole = (role: string, known: readonly string[]) =>
  role === "owner" || (role !== "public" && known.includes(role));
