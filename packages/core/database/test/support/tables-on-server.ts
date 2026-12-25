// Reads from the server what tables a database has, so that two databases can be compared. And a server that goes away.
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import { type DatabaseOptions, openPool, type Pool } from "../../src/connect/connect.ts";

type Rows = readonly Readonly<Record<string, unknown>>[];

/** Asks past the framework, with a connection that is closed again. */
export async function askServer(options: DatabaseOptions, ...texts: readonly string[]): Promise<Rows> {
  const pool = await openPool({ ...options, max: 1 });
  try {
    return await pool.use(async ({ query }) => {
      let rows: Rows = [];
      for (const text of texts) {
        rows = (await query(text, [])).rows;
      }
      return rows.map((row) => ({ ...row }));
    });
  } finally {
    await pool.close();
  }
}

const inPostgres = {
  columns: `SELECT table_name AS t, column_name || ' ' || data_type || ' ' || coalesce(character_maximum_length::text, '')
      || ' ' || coalesce(collation_name, '') || ' ' || is_nullable || ' ' || coalesce(column_default, '') AS line
    FROM information_schema.columns WHERE table_schema = 'public'`,
  indexes: "SELECT tablename AS t, indexdef AS line FROM pg_indexes WHERE schemaname = 'public'",
  constraints: `SELECT conrelid::regclass::text AS t, conname || ' ' || pg_get_constraintdef(oid) AS line
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'`,
};

async function readMariadb({ query }: Parameters<Parameters<Pool["use"]>[0]>[0]): Promise<[string, string][]> {
  const { rows } = await query(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()",
    [],
  );
  const lines: [string, string][] = [];
  for (const { t } of rows) {
    const [made] = (await query(`SHOW CREATE TABLE \`${t}\``, [])).rows;
    const text = String(made?.["Create Table"]);
    lines.push(...text.split("\n").map((line): [string, string] => [String(t), line.trim().replace(/,$/, "")]));
  }
  return lines;
}

/** Each table with its columns, indexes and keys, as the server writes them. Their order does not count. */
export async function tablesOnServer(options: DatabaseOptions): Promise<Readonly<Record<string, readonly string[]>>> {
  const pool = await openPool({ ...options, max: 1 });
  try {
    const lines = await pool.use(async (connection) => {
      if (options.engine === "mariadb") {
        return readMariadb(connection);
      }
      const found: [string, string][] = [];
      for (const text of Object.values(inPostgres)) {
        const { rows } = await connection.query(text, []);
        found.push(...rows.map(({ t, line }): [string, string] => [String(t).replaceAll('"', ""), String(line)]));
      }
      return found;
    });
    // The months depend on the day of the test, so they are left out. Their own test looks at them.
    const lasting = lines.filter(([table, line]) => !/_\d{6}$/.test(table) && !/^\(?PARTITION `p\d{6}`/.test(line));
    const tables = Map.groupBy(
      lasting.map(([table, line]): [string, string] => [table, line.replace(/^\((?=PARTITION)/, "")]),
      ([table]) => table,
    );
    return Object.fromEntries(
      [...tables].toSorted().map(([table, some]) => [table, some.map(([, line]) => line).toSorted()]),
    );
  } finally {
    await pool.close();
  }
}

/**
 * The same server at another port. It goes away as soon as somebody says `word`: before the server hears it, or when
 * the server has done it and its answer is on the way.
 */
export async function goesAwayAt(
  t: TestContext,
  options: DatabaseOptions,
  word: string,
  isHeard: boolean,
): Promise<DatabaseOptions> {
  const open = new Set<Socket>();
  const proxy = createServer((client) => {
    const server = connect(Number(options.port), options.host);
    let isSaid = false;
    open.add(client).add(server);
    client.on("error", () => {}).on("close", () => server.destroy());
    server.on("error", () => {}).on("close", () => client.destroy());
    server.on("data", (data) => (isSaid ? end() : client.write(data)));
    client.on("data", (data) => {
      isSaid ||= data.includes(word);
      if (isSaid && !isHeard) {
        end();
      } else {
        server.write(data);
      }
    });
  });
  const end = () => {
    proxy.close();
    for (const socket of open) {
      socket.destroy();
    }
  };
  t.after(end);
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  return { ...options, host: "127.0.0.1", port: (proxy.address() as AddressInfo).port };
}
