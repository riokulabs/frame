// Who comes with a token (RFC 39 rules 6 to 10).
import { timingSafeEqual } from "node:crypto";
import type { Asker } from "@unpublished/access";
import { type Database, DatabaseError, type FoundToken, findToken } from "@unpublished/database";
import type { TokenKeys } from "./key-ring.ts";
import { isInForm, readSecret } from "./secret.ts";

export type TokenAnswer =
  | { readonly kind: "token"; readonly asker: Asker; readonly workspaceId: string }
  | { readonly code: "auth.required" | "auth.principal_inactive" | "auth.token_ended" | "system.busy" };

/** The first check that fails is the answer. Nothing is kept for the next request, also not that a text was wrong. */
export async function whoAsks(database: Database, keys: TokenKeys, text: string): Promise<TokenAnswer> {
  if (!isInForm(text)) {
    return { code: "auth.required" }; // It waits for nothing.
  }
  await keys.ready();
  const secret = readSecret(text, keys.counting);
  if (secret === undefined) {
    // It can be a good one with a key that this server could not read yet. Its program could throw it away.
    return { code: keys.isOld ? "system.busy" : "auth.required" };
  }
  const { workspaceId } = secret;
  const found = await lookUp(database, workspaceId, secret.id);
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
    workspaceId,
  };
}

const cannotSay: ReadonlySet<string> = new Set([
  ...["database.unavailable", "database.busy", "database.conflict", "database.too_slow"],
]);

/** A token that could not be looked up is never treated as if there were none. Every other failure is a fault. */
async function lookUp(database: Database, workspaceId: string, id: string): Promise<FoundToken | "busy" | undefined> {
  try {
    return await findToken(database, workspaceId, id);
  } catch (error) {
    if (error instanceof DatabaseError && cannotSay.has(error.code)) {
      return "busy";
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
