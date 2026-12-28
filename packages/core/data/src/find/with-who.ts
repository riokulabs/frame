// Who asks, in the same statement as what they ask for (RFC 81 rules 10 to 13).
import type { Session } from "@unpublished/database";
import { type AskerSlots, type Guess, heldAsker, isSamePrincipal, principalFrom, rolesWith } from "../who/who.ts";

/** It is somebody else than the question was written for, or nobody who may ask. */
class WrongGuess extends Error {}

/** The column, whose form is `json`. */
export const whoOf = (session: Session, asker: AskerSlots) => rolesWith(session, asker).as("who");

/** The roles of whoever asks stand beside each row. They are compared, and taken off, before anything else is read out of one. */
export function withoutWho<Row extends Readonly<Record<string, unknown>>>(
  guess: Guess,
  rows: readonly Row[],
): readonly Omit<Row, "who">[] {
  if (rows[0] !== undefined) {
    check(guess, rows[0]["who"]);
  }
  return rows.map(({ who: _who, ...row }) => row);
}

/** Behind a list without a row: nobody came along. It shows nothing, so it may have been read a moment before. */
export async function askWho(session: Session, guess: Guess): Promise<void> {
  const [row] = await session.rows(rolesWith(session, heldAsker(guess.asker)), { roles: "json" });
  check(guess, row?.roles);
}

function check({ asker, principal }: Guess, roles: unknown): void {
  const found = principalFrom(asker, roles);
  if (found === undefined || !isSamePrincipal(found, principal)) {
    throw new WrongGuess("Somebody else asks than the one for whom this was written.");
  }
}
