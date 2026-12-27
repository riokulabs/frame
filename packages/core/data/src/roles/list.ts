// Who has which role (RFC 38 rule 24).
import type { Access, Asker, Principal } from "@unpublished/access";
import type { Session } from "@unpublished/database";
import { checkValue } from "@unpublished/schema";
import { notFound, RaisedDataError } from "../error.ts";
import { sessionOf } from "../run/run.ts";
import type { At } from "../save/save.ts";

export interface RolePage {
  /** By member and role. One that the app no longer has is here too. */
  readonly roles: readonly {
    readonly member: string;
    readonly role: string;
    /** Absent: it came from the command line. */
    readonly givenBy?: string;
    readonly givenAt: string;
  }[];
  /** For `after`, if there are more. It holds only what stands on this page. */
  readonly next?: string;
}
interface Question {
  readonly asker: Asker;
  /** Absent: all members. */
  readonly member?: string;
  readonly after?: string;
}
/** `readers` are the principals of the asker. An error of the database stays as it is. */
export type ListRoles = (at: At, readers: readonly Principal[], of: Question) => Promise<RolePage>;

const pageSize = 200;

export const listRolesWith =
  (access: Pick<Access, "ruleOf">): ListRoles =>
  async (at, readers, { asker, member, after }) => {
    const { sides, never } = access.ruleOf(readers, "core.role.list");
    const maySeeAll = sides.length > 0 && !never;
    if (member === undefined && !maySeeAll) {
      throw new RaisedDataError("access.denied", "You may not see the roles of every member.");
    }
    // For another member it asks nothing, so nobody learns whether there is one.
    const isOpen = maySeeAll || (readers.length > 0 && member === ownOf(asker));
    if (member !== undefined && !(isOpen && isId(member))) {
      throw notFound();
    }
    const session = sessionOf(at);
    const begin = after === undefined ? undefined : readMark(after);
    const found = await rolesFrom(session, member, begin);
    if (member !== undefined && found.length === 0 && !(await isThere(session, member))) {
      throw notFound();
    }
    const roles = found.slice(0, pageSize);
    const last = found.length > pageSize ? roles.at(-1) : undefined;
    return { roles, ...(last && { next: `${last.member}:${last.role}` }) };
  };

/** An agent has no roles yet, and its member is not the one who asks. */
const ownOf = (asker: Asker) => (asker.kind === "member" || asker.kind === "token" ? asker.member : undefined);
const isId = (value: unknown) => checkValue({ type: "id" }, value).ok;

type Begin = Pick<RolePage["roles"][number], "member" | "role">;

function readMark(mark: string): Begin {
  const [member = "", ...rest] = mark.split(":");
  const role = rest.join(":");
  // PostgreSQL has no text with this character, and would end the transaction.
  if (role === "" || role.includes("\0") || !isId(member)) {
    throw new RaisedDataError(
      "data.page_mark_invalid",
      "This mark is not good for this list. Begin with the first page.",
    );
  }
  return { member, role };
}

/** One more than a page has. */
async function rolesFrom(session: Session, member: string | undefined, begin: Begin | undefined) {
  const all = session.build
    .selectFrom("sys_member_role")
    .select(["member_id", "role", "given_by", "given_at"])
    .where("workspace_id", "=", session.workspaceId)
    .orderBy("member_id")
    .orderBy("role")
    .limit(pageSize + 1);
  const ofMember = member === undefined ? all : all.where("member_id", "=", member);
  const query =
    begin === undefined
      ? ofMember
      : ofMember.where(({ eb, and, or }) =>
          or([
            eb("member_id", ">", begin.member),
            and([eb("member_id", "=", begin.member), eb("role", ">", begin.role)]),
          ]),
        );
  const rows = await session.rows(query, { member_id: "id", role: "text", given_by: "id", given_at: "datetime" });
  return rows.map(({ member_id, role, given_by, given_at }) => ({
    ...{ member: String(member_id), role: String(role), givenAt: String(given_at) },
    ...(given_by !== null && { givenBy: given_by }),
  }));
}

/** Also one who is not active: whoever may see all roles sees theirs too. */
async function isThere({ build, rows, workspaceId }: Session, member: string): Promise<boolean> {
  const query = build.selectFrom("sys_member").select("id").where("workspace_id", "=", workspaceId);
  return (await rows(query.where("id", "=", member), { id: "id" })).length > 0;
}
