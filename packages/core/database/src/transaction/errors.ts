// What a caller hears when the database cannot do something (RFC 16).
export type DatabaseErrorCode =
  "database.failed" | "database.unavailable" | "database.unsupported_server" | "workspace.missing";

/** Its message never holds text of the server, an address, an account or a value (RFC 16, rule 43). */
export class DatabaseError extends Error {
  readonly code: DatabaseErrorCode;

  constructor(code: DatabaseErrorCode, message: string) {
    super(message);
    this.name = "DatabaseError";
    this.code = code;
  }
}
