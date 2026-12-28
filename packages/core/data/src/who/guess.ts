// Which roles somebody with a token had last time (RFC 81 rules 8, 9 and 12). It decides only how a statement is written: the
// records count if the database says in the same answer that it is so.
import type { Asker, Principal } from "@unpublished/access";
import type { Database, DatabaseError } from "@unpublished/database";
import { LastUsed } from "../last-used.ts";
import { type ByToken, type MemberWithRoles, principalFrom } from "./principals.ts";

export interface Guess {
  readonly asker: ByToken;
  readonly principal: MemberWithRoles;
  /** It was wrong, or something failed with it. */
  forget(): void;
}
/** Of one opened database. */
export interface Guesses {
  /** For a cookie there is none: whether somebody is a member is asked before any code runs for them. */
  for(workspaceId: string, asker: Asker): Guess | undefined;
  /** What the database has just said. */
  remember(workspaceId: string, asker: Asker, found: readonly Principal[]): void;
}

const mostGuesses = 10_000;
const known = new WeakMap<Database, Guesses>();
export function guessesOn(database: Database): Guesses {
  const found = known.get(database) ?? newGuesses(mostGuesses);
  known.set(database, found);
  return found;
}

function newGuesses(most: number): Guesses {
  const all = new LastUsed<MemberWithRoles>(most);
  const keyOf = (workspaceId: string, { token, member }: ByToken) => `${workspaceId} ${token} ${member}`;
  return {
    for(workspaceId, asker) {
      if (asker.kind !== "token") {
        return undefined;
      }
      const key = keyOf(workspaceId, asker);
      const principal = all.known(key);
      return principal && { asker, principal, forget: () => all.forget(key, principal) };
    },
    remember(workspaceId, asker, [found, ...others]) {
      if (asker.kind === "token" && found?.kind === "member" && others.length === 0) {
        all.put(keyOf(workspaceId, asker), found);
      }
    },
  };
}

/** The whole of it, so that something new in a principal is compared too. Both were made by the same code. */
export const isSamePrincipal = (one: Principal, other: Principal): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/** It is somebody else than the statement was written for, or nobody who may ask. */
export class WrongGuess extends Error {}

/** Call it with what the database says of the roles before anything else is read out of its answer. */
export function checkGuess({ asker, principal }: Guess, roles: unknown): void {
  const found = principalFrom(asker, roles);
  if (found === undefined || !isSamePrincipal(found, principal)) {
    throw new WrongGuess("Somebody else asks than the one for whom this was written.");
  }
}

/**
 * Whether an error of the database is the answer, though the statement was written for the roles of a guess. By name, so that a new
 * code goes the careful way. All of them say nothing about the statement, and whoever asked once more would wait twice.
 */
const comesAtOnce: ReadonlySet<string> = new Set(["database.busy", "database.conflict", "database.unavailable"]);
export async function isAnswer(
  { code }: DatabaseError,
  guess: Guess,
  whoNow: () => Promise<readonly Principal[]>,
): Promise<boolean> {
  if (comesAtOnce.has(code)) {
    // Somebody may have locked a table that only the old roles need, so the next question asks first who it is.
    if (code !== "database.busy") {
      guess.forget();
    }
    return true;
  }
  const [now, ...others] = await whoNow().catch((error: unknown) => {
    guess.forget();
    throw error;
  });
  return now !== undefined && others.length === 0 && isSamePrincipal(now, guess.principal);
}
