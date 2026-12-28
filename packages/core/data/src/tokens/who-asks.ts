// Who comes with a token (RFC 39 rules 6 to 10).
import { timingSafeEqual } from "node:crypto";
import type { Asker } from "@unpublished/access";
import { type Database, DatabaseError, type FoundToken, findTokens } from "@unpublished/database";
import type { TokenKeys } from "./key-ring.ts";
import { isInForm, readSecret, type Secret } from "./secret.ts";

export type TokenAnswer =
  | { readonly kind: "token"; readonly asker: Asker; readonly workspaceId: string }
  | { readonly code: "auth.required" | "auth.principal_inactive" | "auth.token_ended" | "system.busy" };

/** What somebody has read in the text of a token already, or that nothing is in it, and with which keys. */
export interface ReadBefore {
  readonly secret: Secret | undefined;
  /** `counting` of the keys. If that is another list by now, the text is read again: a key may count no more. */
  readonly by: readonly Uint8Array[];
}

/** The first check that fails is the answer. Nothing is kept for the next request, also not that a text was wrong. */
export async function whoAsks(
  database: Database,
  keys: TokenKeys,
  text: string,
  before?: ReadBefore,
): Promise<TokenAnswer> {
  const [answer] = await whoAskEach(database, keys, [text], before);
  if (answer === undefined) {
    throw new TypeError("Nobody was asked about.");
  }
  return answer;
}

/** The same for up to 200, in their order, with one statement for each workspace. `before` only for one alone. */
export async function whoAskEach(
  database: Database,
  keys: TokenKeys,
  texts: readonly string[],
  before?: ReadBefore,
): Promise<readonly TokenAnswer[]> {
  if (texts.some(isInForm)) {
    await keys.ready(); // Without one in the right form, it waits for nothing.
  }
  const secrets =
    before !== undefined && before.by === keys.counting
      ? [before.secret]
      : texts.map((text) => (isInForm(text) ? readSecret(text, keys.counting) : undefined));
  const { isOld } = keys; // Together with the keys: during the look into the database, a new one can come.
  const found = new Map<Secret, FoundToken | "busy" | undefined>();
  const known = secrets.filter((one) => one !== undefined);
  for (const [workspaceId, some] of Map.groupBy(known, (one) => one.workspaceId)) {
    const tokens = await lookUp(database, workspaceId, [...new Set(some.map(({ id }) => id))]);
    some.forEach((one) => void found.set(one, tokens === "busy" ? tokens : tokens.get(one.id)));
  }
  return texts.map((text, index) => {
    const secret = secrets[index];
    if (secret === undefined) {
      // It can be a good one with a key that this server could not read yet. Its program could throw it away.
      return { code: isInForm(text) && isOld ? "system.busy" : "auth.required" };
    }
    return answerOf(secret, found.get(secret));
  });
}

function answerOf(secret: Secret, found: FoundToken | "busy" | undefined): TokenAnswer {
  if (found === "busy") {
    return { code: "system.busy" };
  }
  if (found === undefined || !isSame(found.hash, secret.hash)) {
    return { code: "auth.required" };
  }
  if (!found.isMemberActive) {
    return { code: "auth.principal_inactive" };
  }
  if (!found.counts) {
    return { code: "auth.token_ended" };
  }
  const { token, member } = found;
  return {
    kind: "token",
    asker: { kind: "token", token, member, scope: scopeOf(found), secret: secret.id },
    workspaceId: secret.workspaceId,
  };
}

const cannotSay: ReadonlySet<string> = new Set([
  ...["database.unavailable", "database.busy", "database.conflict", "database.too_slow"],
]);

/** A token that could not be looked up is never treated as if there were none. Every other failure is a fault. */
async function lookUp(database: Database, workspaceId: string, ids: readonly string[]) {
  try {
    return await findTokens(database, workspaceId, ids);
  } catch (error) {
    if (error instanceof DatabaseError && cannotSay.has(error.code)) {
      return "busy" as const;
    }
    throw error;
  }
}

function isSame(one: string, other: string): boolean {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Nobody knows how much one of another kind may do. */
function scopeOf({ scope }: FoundToken): "everything" | "read" {
  if (scope !== "everything" && scope !== "read") {
    throw new Error("A token in the table sys_token has a scope that this version does not know.");
  }
  return scope;
}
