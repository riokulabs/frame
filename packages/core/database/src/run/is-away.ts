// Whether the database could not be reached at all. The signs of life say that already.
import { DatabaseError } from "../transaction/transaction.ts";

const codes: ReadonlySet<string> = new Set(["database.unavailable", "database.busy"]);
export const isAway = (error: unknown) => error instanceof DatabaseError && codes.has(error.code);
