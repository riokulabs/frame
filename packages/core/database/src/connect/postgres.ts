// The driver for PostgreSQL. What it does not get from us it looks for in the environment and in files of the computer,
// so the port, the account, the password and TLS are always given (RFC 16, rule 42).
import type { Socket } from "node:net";
import { getCACertificates } from "node:tls";
import type { Query, QueryResult } from "pg";
import type { ColumnType, Refusal } from "../transaction/transaction.ts";
import type { Answer, DatabaseOptions, Line } from "./connect.ts";

/** Loaded with the first connection. An app uses one database, and the driver of the other would only slow the start. */
let pg: typeof import("pg").default | undefined;

// json, jsonb, date, time, timestamp and timestamptz. values.ts reads them. As a Date, a date and a timestamp would be read
// in the time zone of the computer.
const texts = new Set([114, 3802, 1082, 1083, 1114, 1184]);

/** The numbers of the types that a table of the framework has. */
const types = new Map<number, ColumnType>([
  [2950, "id"],
  [25, "text"],
  [1042, "text"], // char
  [1043, "text"], // varchar
  [20, "bigint"],
  [1700, "decimal"],
  [701, "float"],
  [16, "boolean"],
  [1082, "date"],
  [1083, "time"],
  [1114, "moment"],
  [1184, "moment"],
  [114, "json"],
  [3802, "json"],
]);

/** All that DISCARD ALL does, but for the names of statements. */
const cleaning =
  "CLOSE ALL; SET SESSION AUTHORIZATION DEFAULT; RESET ALL; UNLISTEN *; SELECT pg_catalog.pg_advisory_unlock_all(); " +
  "DISCARD TEMP; DISCARD SEQUENCES";

const withBehind = (text: string, behind: string | undefined) => (behind === undefined ? text : `${text}; ${behind}`);

/** The driver calls this for each statement of a message. Its types leave it out. */
interface AnsweredQuery extends Query {
  handleCommandComplete?: (answer: { readonly text: string }, connection: unknown) => unknown;
}

/** What the server said, without its text. Nothing when the error is of the driver. */
export function refusalInPostgres(error: unknown): Refusal | undefined {
  if (pg === undefined || !(error instanceof pg.DatabaseError) || error.code === undefined) {
    return undefined;
  }
  const { code, constraint, table } = error;
  return { code, constraint, table };
}

function answerOf({ rows, rowCount, fields }: QueryResult): Answer {
  const columns = fields.map(({ name }) => name);
  return { rows, columns, types: fields.map(({ dataTypeID }) => types.get(dataTypeID)), count: rowCount ?? 0 };
}

export async function openPostgres(options: DatabaseOptions, socket: Socket): Promise<Line> {
  const { host, port = 5432, name, user, password, tls } = options;
  pg ??= (await import("pg")).default;
  const { Client, Query: DriverQuery, types: parsers } = pg;
  // Somebody can have given up while the driver was loaded, and connecting would open the socket again.
  if (socket.destroyed) {
    throw new Error("The connection was given up.");
  }
  const client = new Client({
    ...{ host, port, database: name, user },
    // As a function, because the driver takes an empty text for "not given".
    password: () => password?.reveal() ?? "",
    // Only "ca" is taken over: whatever else stands there must not switch the check off. As in mariadb.ts.
    ssl: tls === false ? false : { rejectUnauthorized: true, ca: tls?.ca || getCACertificates() },
    // Otherwise PGSSLNEGOTIATION decides how the encryption begins.
    sslnegotiation: "postgres",
    stream: () => socket,
    types: { getTypeParser: (type, format) => (texts.has(type) ? String : parsers.getTypeParser(type, format)) },
  });
  // Otherwise PGOPTIONS, PGREPLICATION and PGAPPNAME go to the server too. An empty value here would not stop them.
  Object.assign(client, { getStartupConf: () => ({ user, database: name }) });
  // Without a listener, a connection that breaks while nobody uses it would end the process. The driver takes no statement
  // any more, but the server may close the line only later. connect.ts looks at the socket.
  client.on("error", () => socket.destroy());
  await client.connect();
  /** Unlike DISCARD ALL, the cleaning goes through in an open transaction. The next caller would save what stands in it. */
  const refuseIfOpen = () => {
    if (client.getTransactionStatus() !== "I") {
      throw new Error("A transaction was left open.");
    }
  };
  return {
    async query(text, values) {
      // A text of several statements has an answer for each, and the last one counts. The types of the driver leave that out.
      const answers = (await client.query(text, [...values])) as QueryResult | readonly QueryResult[];
      const last = "rows" in answers ? answers : answers.at(-1);
      if (last === undefined) {
        throw new Error("The driver gave no answer.");
      }
      return answerOf(last);
    },
    // Given as an object with a name, the driver would copy each question once more, with all that describes its properties.
    named: async (name, text, values) =>
      answerOf(
        await new Promise<QueryResult>((resolve, reject) => {
          const query = new DriverQuery(text, [...values], (error, result) =>
            error ? reject(error) : resolve(result),
          );
          client.query(Object.assign(query, { name }));
        }),
      ),
    async clean(behind) {
      await client.query(withBehind(cleaning, behind));
      refuseIfOpen();
    },
    async finish(how, onAnswer, { cleans, settings }) {
      // The driver has one error for the whole message, also when only the cleaning failed. So the answers are read as they come.
      await new Promise<void>((resolve, reject) => {
        const query: AnsweredQuery = new DriverQuery(
          cleans ? withBehind(`${how}; ${cleaning}`, settings) : how,
          (error) => (error ? reject(error) : resolve()),
        );
        const { handleCommandComplete } = query;
        query.handleCommandComplete = function (answer, connection) {
          onAnswer(answer.text);
          return handleCommandComplete?.call(this, answer, connection);
        };
        client.query(query);
      });
      refuseIfOpen();
    },
    isInTransaction: () => client.getTransactionStatus() !== "I",
    // The types of the driver leave it out.
    openedAs: (client as unknown as { readonly processID: number | null }).processID ?? undefined,
    end: () => client.end(),
  };
}
