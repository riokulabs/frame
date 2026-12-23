// The driver for MariaDB.
import type { Socket } from "node:net";
import { getCACertificates } from "node:tls";
import { type ConnectionConfig, createConnection } from "mariadb";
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
    // connect.ts has the only time limit.
    connectTimeout: 0,
    stream: (use: (error: undefined, stream: Socket) => void) => use(undefined, socket.connect(port, host)),
  } satisfies ConnectionConfig;
}

export async function openMariadb(options: DatabaseOptions, socket: Socket): Promise<Line> {
  const connection = await createConnection(settingsOf(options, socket));
  // As in postgres.ts.
  connection.on("error", () => {});
  return {
    async query(text, values) {
      const answer = await connection.execute(text, [...values]);
      return Array.isArray(answer) ? { rows: answer, count: answer.length } : { rows: [], count: answer.affectedRows };
    },
    end: () => connection.end(),
  };
}
