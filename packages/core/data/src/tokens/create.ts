// Making a token (RFC 39 rules 12 to 15, 28 and 35).
import type { Asker } from "@unpublished/access";
import { type Session, stored } from "@unpublished/database";
import { RaisedDataError } from "../error.ts";
import { changeMember, lockMember, ofCore, type Save } from "../save/save.ts";
import type { TokenKeys } from "./key-ring.ts";
import { makeSecret } from "./secret.ts";

/** The input of `core.token.create`, which the catalog has checked. */
export interface NewToken {
  /** 1 to 80 characters. */
  readonly name: string;
  readonly scope: "everything" | "read";
  /** From 1 to 365. */
  readonly days: number;
}
export interface MadeToken {
  readonly id: string;
  readonly version: number;
  /** To be shown once, and to be kept nowhere. */
  readonly secret: string;
  readonly endsAt: string;
}

const mostTokens = 50;
const hourMs = 3_600_000;

/**
 * For the member who asks. After `part` and before `end` of `save`. Whether they may make one is tested before: here, only
 * their token cannot be more than they are.
 */
export function createToken(
  save: Save,
  /** `key` was read before the transaction, because it stands in another database. */
  { keys, key }: { readonly keys: Pick<TokenKeys, "forNewToken">; readonly key: Uint8Array | undefined },
  by: Asker,
  { name, scope, days }: NewToken,
): Promise<MadeToken> {
  const own = ofCore(save);
  const { session, head } = own;
  return own.during(async () => {
    // The same member as in the history, or a token would belong to somebody who never asked for one.
    if (by.kind !== "member" || by.member !== head.member) {
      throw new TypeError("Only a member who asks in person can make a token, and only for themselves.");
    }
    const member = await lockMember(own, by.member);
    if (member === undefined) {
      throw new RaisedDataError("access.denied", "You may not do this."); // Suspended since the right was tested.
    }
    const now = await session.now();
    // After the lock, so that of two at the same moment one sees the token of the other.
    if ((await countOf(session, member.id, now)) >= mostTokens) {
      throw new RaisedDataError(
        "access.too_many_tokens",
        `You have ${mostTokens} tokens already. Stop one that is not used.`,
      );
    }
    const [id, secret] = [head.newId(), makeSecret(session.workspaceId, key ?? (await keys.forNewToken(session)))];
    // Hours and not days: a day of a time zone can have 23 or 25.
    const endsAt = new Date(Date.parse(now) + days * 24 * hourMs).toISOString();
    const { build, workspaceId } = session;
    const [workspace_id, made_at] = [workspaceId, stored("datetime", now)];
    await session.run(
      build.insertInto("sys_token").values({
        ...{ workspace_id, id, version: 1, member_id: member.id, name, scope, days, made_at },
        ...{ ends_at: stored("datetime", endsAt), stopped_at: null, stopped_by: null },
      }),
    );
    await session.run(
      build.insertInto("sys_token_secret").values({
        ...{ workspace_id, id: secret.id, token_id: id, hash: secret.hash, first: secret.start, made_at },
        ...{ ends_at: null, used_at: null },
      }),
    );
    await changeMember(own, member, { field: "tokens", added: [{ id, name }] });
    return { id, version: 1, secret: secret.text, endsAt };
  });
}

/** Those that ended or were stopped do not count. */
async function countOf({ build, workspaceId, rows }: Session, member: string, now: string): Promise<number> {
  const query = build
    .selectFrom("sys_token")
    .select(({ fn }) => fn.count("id").as("count"))
    .where("workspace_id", "=", workspaceId)
    .where("member_id", "=", member)
    .where("stopped_at", "is", null)
    .where("ends_at", ">", stored("datetime", now));
  const [found] = await rows(query, { count: "integer" });
  return Number(found?.count);
}
