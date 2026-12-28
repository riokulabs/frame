// What a caller hears when the database cannot do something (RFC 16).
import type { KeyUse } from "../connect/connect.ts";

export type DatabaseErrorCode =
  | "database.busy"
  | "database.conflict"
  | "database.failed"
  | "database.outcome_unknown"
  | "database.reference"
  | "database.too_slow"
  | "database.unavailable"
  | "database.unique"
  | "database.unsupported_server"
  | "workspace.missing";

/** What is known of the error of the server. Its text is left out, because it repeats values (RFC 16, rule 44). */
export interface ServerCause {
  /** Of PostgreSQL a text, of MariaDB a number. */
  readonly code: string | number;
  readonly constraint?: string;
  /** Where `constraint` stands. */
  readonly table?: string;
  /** With placeholders. */
  readonly statement?: string;
}

/** Its message never holds text of the server, an address, an account or a value (RFC 16, rule 43). */
export class DatabaseError extends Error {
  readonly code: DatabaseErrorCode;
  declare readonly cause?: ServerCause;
  /** What a taken value or a missing target is about, if it is known (rules 45 and 46). */
  declare readonly collection?: KeyUse["collection"];
  declare readonly fields?: KeyUse["fields"];
  /** The database can be read, and the transaction could not begin because it takes no changes. */
  declare readonly takesNoChanges?: true;

  constructor(code: DatabaseErrorCode, message: string, cause?: ServerCause, use?: KeyUse) {
    super(message, cause === undefined ? {} : { cause });
    this.name = "DatabaseError";
    this.code = code;
    Object.assign(this, use && { collection: use.collection, fields: use.fields });
  }
}

/** What a driver finds in an error of the server. The table is that of the constraint. */
export interface Refusal {
  readonly code: string | number;
  readonly constraint?: string | undefined;
  readonly table?: string | undefined;
}

export const unavailable = (cause?: ServerCause) =>
  new DatabaseError(
    "database.unavailable",
    "The database cannot be used now. Check that it runs, and that its address, account, password and TLS are right.",
    cause,
  );

/** A standby, or a server that is set to reading alone. */
export const takesNoChanges = (cause: ServerCause): DatabaseError =>
  Object.assign(unavailable(cause), { takesNoChanges: true } as const);

export const busy = () =>
  new DatabaseError(
    "database.busy",
    "All connections to the database are in use, for 2 seconds now. The database answers. Try again later.",
  );

// PostgreSQL has texts, MariaDB has numbers. 23001 is what PostgreSQL 18 says for ON DELETE RESTRICT.
const taken: ReadonlySet<string | number> = new Set(["23505", 1062]);
const pointing: ReadonlySet<string | number> = new Set(["23503", "23001", 1451, 1452]);
/** It allows only reading. In a `read` the same code means that somebody tried to write. */
export const readOnly: ReadonlySet<string | number> = new Set(["25006", 1290]);
/** It ended the statement, because its time was over (rule 27). */
const late: ReadonlySet<string | number> = new Set(["57014", 1969]);
/** It answers, but cannot work now (rule 49). */
const away: ReadonlySet<string | number> = new Set([
  ...["25P03", "57P01", "57P02", "57P03", "57P05", "53100", "53300"],
  ...[1021, 1040, 1047, 1053],
]);

export const tooSlow = (cause?: ServerCause) =>
  new DatabaseError(
    "database.too_slow",
    "A statement took too long, so the database ended it. Nothing was saved. Ask for less.",
    cause,
  );

/** Too many connections, of all or of this account. */
const full: ReadonlySet<string | number> = new Set(["53300", 1040, 1203, 1226]);

/** The account may not do this with a table that is there. */
const forbidden: ReadonlySet<string | number> = new Set(["42501", 1142, 1143]);

export const isAway = (cause: ServerCause | undefined) => cause !== undefined && away.has(cause.code);
export const isFull = (cause: ServerCause | undefined) => cause !== undefined && full.has(cause.code);
export const isForbidden = (cause: ServerCause | undefined) => cause !== undefined && forbidden.has(cause.code);

/** `broke`: another connection may do it. `hung`: the server had its time, so it is not asked again (rule 47). */
export type Beginning = "broke" | "hung";
const beginnings = new WeakMap<object, Beginning>();

/** Marks the error of a connection that broke before its transaction began, so that the pool can replace it (rule 6). */
export function notBegun(error: DatabaseError, how: Beginning): DatabaseError {
  beginnings.set(error, how);
  return error;
}
export const beginningOf = (error: unknown): Beginning | undefined =>
  error instanceof DatabaseError ? beginnings.get(error) : undefined;

const named = new WeakSet<DatabaseError>();
/** Marks the error of a statement that failed only because it had a name. Nothing of its transaction was saved. */
export const markNamed = (error: DatabaseError): void => void named.add(error);
export const failedByName = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && named.has(error);

/** Only the pool of the connection may read the mark. A call inside that of another database would show it to that one too. */
export function leavePool(error: unknown): void {
  if (error instanceof DatabaseError) {
    beginnings.delete(error);
  }
}

/** The error for a statement that the server refused. `refusal` is absent when it was the driver. */
export function refused(
  refusal: Refusal | undefined,
  statement: string,
  keyOf: ((constraint: string, table: string) => KeyUse | undefined) | undefined,
): DatabaseError {
  if (refusal === undefined) {
    return new DatabaseError("database.failed", "The database refused a statement.");
  }
  const { code, constraint, table } = refusal;
  const cause: ServerCause = {
    ...{ code, statement },
    ...(constraint !== undefined && { constraint }),
    ...(table !== undefined && { table }),
  };
  if (away.has(code)) {
    return unavailable(cause);
  }
  if (late.has(code)) {
    return tooSlow(cause);
  }
  const use = constraint === undefined || table === undefined ? undefined : keyOf?.(constraint, table);
  if (taken.has(code)) {
    return new DatabaseError("database.unique", "Another record has this value or this ID already.", cause, use);
  }
  if (pointing.has(code)) {
    const message = "The record that this one points to does not exist, or another record still points to this one.";
    return new DatabaseError("database.reference", message, cause, use);
  }
  return new DatabaseError("database.failed", "The database refused a statement.", cause);
}

/** Whoever asked can make these happen, and the code that saves makes a refusal of them. */
const ofCaller: ReadonlySet<string> = new Set(["database.unique", "database.reference"]);
/**
 * For a trace: the code of a failure that is ours. Nothing for a refusal, and for what the code of the app throws: whether that is a
 * fault is known around it.
 */
export const faultIn = (error: unknown): string | undefined =>
  error instanceof DatabaseError && !ofCaller.has(error.code) ? error.code : undefined;
