// The entry for a member whom nobody let in by an action: the operator added them, or they signed up (RFC 38 rule 25, RFC 45
// rule 47, RFC 24 rules 33 to 37).
import type { Json } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { FieldChange } from "./collect.ts";
import { writeHistory } from "./write-history.ts";

export interface AddedMember {
  readonly id: string;
  /** Absent: a member without a name. */
  readonly name?: string;
  /** Each once. */
  readonly roles: readonly string[];
  readonly now: string;
  /** The ID of the entry. */
  readonly commit: string;
  readonly cause: "command" | "sign_up";
}

/**
 * In the transaction that writes the member, and only for a new one. Nobody asked, so it says nobody. The user is left out:
 * no field of a member has them (RFC 50 rule 8).
 */
export async function writeAddedMember(
  session: Session,
  { id, name, roles, now, commit, cause }: AddedMember,
): Promise<void> {
  const action = "core.role.give";
  const field = (own: string, old: Json, value: Json): FieldChange => ({
    ...{ field: { owner: "core", id: own }, old, now: value },
  });
  await writeHistory(
    session,
    { id: commit, now, action, cause },
    [{ name: action }],
    [
      {
        ...{ collection: { owner: "core", id: "col_member", mode: "normal" }, id, kind: "create", version: 1, part: 0 },
        fields: [
          // In the form in which the column has it.
          ...(name === undefined ? [] : [field("fld_name", null, name.normalize("NFC"))]),
          ...(roles.length === 0 ? [] : [field("roles", [], [...roles])]),
        ],
      },
    ],
  );
}
