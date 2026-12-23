// What a caller hears when the database cannot do something (RFC 16).
export type DatabaseErrorCode =
  | "database.conflict"
  | "database.failed"
  | "database.unavailable"
  | "database.unsupported_server"
  | "workspace.missing";

/** What is known of the error of the server. Its text is left out, because it repeats values (RFC 16, rule 44). */
export interface ServerCause {
  /** Of PostgreSQL a text, of MariaDB a number. */
  readonly code: string | number;
}

/** Its message never holds text of the server, an address, an account or a value (RFC 16, rule 43). */
export class DatabaseError extends Error {
  readonly code: DatabaseErrorCode;
  declare readonly cause?: ServerCause;

  constructor(code: DatabaseErrorCode, message: string, cause?: ServerCause) {
    super(message, cause === undefined ? {} : { cause });
    this.name = "DatabaseError";
    this.code = code;
  }
}
