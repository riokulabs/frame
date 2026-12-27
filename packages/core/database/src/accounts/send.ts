// How the functions of this folder reach their tables.
import type { Answer, Engine, Line } from "../connect/connect.ts";
import type { Work } from "../transaction/transaction.ts";

/** Gives the rows as the driver has them. Here each column is a text, an ID too, or null. */
export type Send = (statement: Readonly<Record<Engine, string>>, values: readonly string[]) => Promise<Answer["rows"]>;

/** After a failed statement, `work` lets none reach the server any more (RFC 16 rule 17). */
export const sendTo =
  (engine: Engine, query: Line["query"], work: Work): Send =>
  (statement, values) =>
    work(async () => (await query(statement[engine], values)).rows);

/** A statement that is the same on both, but for the names of its values. */
export const onBoth = (text: string): Readonly<Record<Engine, string>> => {
  let place = 0;
  return { postgres: text.replaceAll("?", () => `$${++place}`), mariadb: text };
};

/** In a statement of `onBoth`, for a list. No values is a mistake of the caller: no server takes an empty list. */
export function placesFor(values: readonly unknown[]): string {
  if (values.length === 0) {
    throw new TypeError("A list in a statement needs a value.");
  }
  return values.map(() => "?").join(", ");
}

/** There is one realm until there are several (RFC 45). */
export const realm = "main";

/** Only what cannot be guessed is safe as a fast hash. */
export function checkSecret(secret: string): void {
  if (secret.length < 32) {
    throw new TypeError("This secret is too short. Make it of 32 random bytes, written as base64url.");
  }
}
