// Which roles somebody with a token had last time (RFC 81 rules 8, 9 and 12). It decides only how a statement is written: the
// records count if the database says in the same answer that it is so.
import type { Asker, Principal } from "@unpublished/access";
import type { Database } from "@unpublished/database";
import { LastUsed } from "../last-used.ts";
import type { ByToken, MemberWithRoles } from "./principals.ts";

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
