// The driver for MariaDB.
import type { Socket } from "node:net";
import { getCACertificates } from "node:tls";
import type { ConnectionConfig, FieldInfo, UpsertResult } from "mariadb";
import { type ColumnType, partOfBlock, questionOfPart, type Refusal } from "../transaction/transaction.ts";
import type { DatabaseOptions, Line } from "./connect.ts";

/** Loaded with the first connection, as in postgres.ts. */
let driver: typeof import("mariadb") | undefined;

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
    // A connection can stay for long, and each prepared statement takes memory of the server.
    prepareCacheLength: 100,
    // Without `setNoDelay`, which the driver calls only for a socket of its own, a call waits 40 milliseconds for TCP.
    stream: (use: (error: undefined, stream: Socket) => void) =>
      use(undefined, socket.setNoDelay(true).connect(port, host)),
  } satisfies ConnectionConfig;
}

const types: Readonly<Partial<Record<FieldInfo["type"], ColumnType>>> = {
  ...{ BIGINT: "bigint", NEWDECIMAL: "decimal", DOUBLE: "float", DATE: "date", TIME: "time", DATETIME: "moment" },
  // The server names a `text` and a `mediumtext` like this too.
  ...{ BLOB: "text", MEDIUM_BLOB: "text", LONG_BLOB: "text", VAR_STRING: "text", STRING: "text" },
};

/** The number of the collation that the server gives to bytes. */
const bytes = 63;
/** The flags of an `enum` and a `set`. */
const chosen = (1 << 8) | (1 << 11);

function typeOf(column: FieldInfo): ColumnType | undefined {
  if (column.dataTypeName !== undefined) {
    return column.dataTypeName === "uuid" ? "id" : undefined;
  }
  if (column.isDataTypeFormatJson()) {
    return "json";
  }
  if (column.type === "TINY") {
    return column.columnLength === 1 ? "boolean" : undefined;
  }
  const type = types[column.type];
  // These have the same types as texts.
  const isOther = column.collation.index === bytes || (column.flags & chosen) !== 0;
  return type === "text" && isOther ? undefined : type;
}

/** The driver puts what it knows of the columns beside the rows. */
type Rows = Record<string, unknown>[] & { readonly meta: readonly FieldInfo[] };

/**
 * As in postgres.ts. The names stand only in the text of the server. A value can stand before `for key` and look like
 * the rest, so only the end counts. That text does not name the table, so it comes from the statement (rule 46).
 */
export function refusalInMariadb(error: unknown, statement: string): Refusal | undefined {
  if (driver === undefined || !(error instanceof driver.SqlError)) {
    return undefined;
  }
  const { errno: code, sqlMessage } = error;
  const text = sqlMessage ?? "";
  if (code === 1062) {
    const [, constraint] = /for key '([^']*)'$/.exec(text) ?? [];
    const [, table] = /^(?:insert into|update|delete from) `([^`]*)`/i.exec(statement) ?? [];
    return { code, constraint, table };
  }
  // The text of any other error can hold a value that looks like this.
  if (code !== 1451 && code !== 1452) {
    return { code };
  }
  const [, table, constraint] = /\(`[^`]*`\.`([^`]*)`, CONSTRAINT `([^`]*)` FOREIGN KEY/.exec(text) ?? [];
  return { code, constraint, table };
}

/** A block that ends with a question gives its rows, and behind them what the block itself did. */
const isOfBlock = (
  given: Rows | UpsertResult | readonly [Rows, UpsertResult],
): given is readonly [Rows, UpsertResult] => Array.isArray(given) && Array.isArray(given[0]);

export async function openMariadb(options: DatabaseOptions, socket: Socket): Promise<Line> {
  driver ??= await import("mariadb");
  // As in postgres.ts.
  if (socket.destroyed) {
    throw new Error("The connection was given up.");
  }
  const connection = await driver.createConnection(settingsOf(options, socket));
  // As in postgres.ts.
  connection.on("error", () => {});
  return {
    async query(text, values) {
      type Given = Rows | UpsertResult | readonly [Rows, UpsertResult];
      // Without values there is nothing to keep apart from the text, and a text alone is one message. To prepare it first makes two.
      const given = await (values.length === 0
        ? connection.query<Given>(text)
        : connection.execute<Given>(text, [...values]));
      const answer = isOfBlock(given) ? given[0] : given;
      return Array.isArray(answer)
        ? {
            rows: answer,
            columns: answer.meta.map((column) => column.name()),
            types: answer.meta.map(typeOf),
            count: answer.length,
          }
        : { rows: [], columns: [], types: [], count: answer.affectedRows };
    },
    async failedPart(error, text) {
      // Only for a key: the server calls each primary key `PRIMARY`, and does not name the table.
      if (driver === undefined || !(error instanceof driver.SqlError) || error.errno !== 1062) {
        return undefined;
      }
      const [row] = await connection.query<Record<string, unknown>[]>(questionOfPart);
      return partOfBlock(text, Number(row?.["part"]));
    },
    async clean(behind) {
      await connection.reset();
      if (behind !== undefined) {
        await connection.query(behind);
      }
    },
    openedAs: connection.threadId ?? undefined,
    end: () => connection.end(),
  };
}
