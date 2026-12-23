// The driver for MariaDB.
import type { Socket } from "node:net";
import { getCACertificates } from "node:tls";
import { type ConnectionConfig, createConnection, type FieldInfo, SqlError, type UpsertResult } from "mariadb";
import type { ServerCause } from "../transaction/transaction.ts";
import type { DatabaseOptions, Line } from "./connect.ts";

/** What the driver is told. A test looks at it, because no result shows whether `pipelining` is off. */
export function settingsOf(options: DatabaseOptions, socket: Socket) {
  const { host, port = 3306, name, user, password, tls } = options;
  return {
    ...{ host, port, database: name, user },
    password: password?.reveal() ?? "",
    // Without "ca", or with an empty one, the driver itself accepts a certificate that nobody trusts, from MariaDB 11.4
    // on (RFC 16, rule 3).
    ssl: tls === false ? false : { rejectUnauthorized: true, ca: tls?.ca || getCACertificates() },
    // Otherwise the server could send us to another one.
    permitRedirect: false,
    // With it, a statement that waits in the driver can run as another one (report 373 of the driver).
    pipelining: false,
    // As a Date, a time would be read in the time zone of the computer (RFC 16, rule 42).
    dateStrings: true,
    // A column that comes twice is refused in session.ts, as on PostgreSQL.
    checkDuplicate: false,
    // values.ts reads JSON. The driver parses only what it knows to be JSON, so a text could be either.
    jsonStrings: true,
    // connect.ts has the only time limit.
    connectTimeout: 0,
    // Without `setNoDelay`, which the driver calls only for a socket of its own, a call waits 40 milliseconds for TCP.
    stream: (use: (error: undefined, stream: Socket) => void) =>
      use(undefined, socket.setNoDelay(true).connect(port, host)),
  } satisfies ConnectionConfig;
}

/** The driver puts what it knows of the columns beside the rows. */
type Rows = Record<string, unknown>[] & { readonly meta: readonly FieldInfo[] };

/** As in postgres.ts. */
export const causeInMariadb = (error: unknown): ServerCause | undefined =>
  error instanceof SqlError ? { code: error.errno } : undefined;

export async function openMariadb(options: DatabaseOptions, socket: Socket): Promise<Line> {
  const connection = await createConnection(settingsOf(options, socket));
  // As in postgres.ts.
  connection.on("error", () => {});
  return {
    async query(text, values) {
      const answer = await connection.execute<Rows | UpsertResult>(text, [...values]);
      return Array.isArray(answer)
        ? { rows: answer, columns: answer.meta.map((column) => column.name()), count: answer.length }
        : { rows: [], columns: [], count: answer.affectedRows };
    },
    clean: () => connection.reset(),
    end: () => connection.end(),
  };
}
