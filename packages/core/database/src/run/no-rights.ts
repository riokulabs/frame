// What MariaDB says of an account without any right in the database, before it looks whether that is there. The account of
// the app gets its rights with the first `expand`, so that is what is missing, and not the password. PostgreSQL lets it in.
import { DatabaseError } from "../transaction/transaction.ts";

export const hasNoRights = (error: unknown): boolean =>
  error instanceof DatabaseError && String(error.cause?.code) === "1044";

/** Only for the account of the app: the one for migrations gets its rights from a person. */
export const noRights = {
  code: "migration.not_applied",
  message: "The account of the app has no right in this database yet. It gets them with the first migration.",
  fix: "Expand the database with the files of this release.",
  /** MariaDB does not tell such an account whether there is a database of this name. */
  otherReason: 'If that was done, "databaseName" names another database.',
} as const;
