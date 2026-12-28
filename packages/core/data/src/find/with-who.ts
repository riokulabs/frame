// Who asks, in the same statement as what they ask for (RFC 81 rules 10 to 13).
import type { Session } from "@unpublished/database";
import { checkGuess, type Guess, rolesWith } from "../who/who.ts";

const whoOf = (session: Session, { asker }: Guess) => rolesWith(session, asker).as("who");

/** The roles of whoever asks stand beside each row. They are compared, and taken off, before anything else is read out of one. */
export async function rowsWithWho<Row extends Readonly<Record<string, unknown>>>(
  session: Session,
  guess: Guess,
  read: (column: ReturnType<typeof whoOf>, form: { readonly who: "json" }) => Promise<readonly Row[]>,
): Promise<readonly Omit<Row, "who">[]> {
  const rows = await read(whoOf(session, guess), { who: "json" });
  if (rows[0] !== undefined) {
    checkGuess(guess, rows[0]["who"]);
  }
  return rows.map(({ who: _who, ...row }) => row);
}

/** Behind a list without a row: nobody came along. It shows nothing, so it may have been read a moment before. */
export async function askWho(session: Session, guess: Guess): Promise<void> {
  const [row] = await session.rows(rolesWith(session, guess.asker), { roles: "json" });
  checkGuess(guess, row?.roles);
}
