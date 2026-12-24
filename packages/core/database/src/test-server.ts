// What a server for tests is (RFC 33 rule 2). The server itself says it, and not the setup that names it.
import { type DatabaseOptions, type Engine, openPool } from "./connect/connect.ts";

export interface TestServer {
  /** `galera`: a MariaDB whose cluster has at least three members. */
  readonly name: Engine | "galera";
  /** Only its numbers, such as "16.15". */
  readonly version: string;
}

const questions = {
  postgres: "SELECT current_setting('server_version') AS version, 0 AS members",
  // Without a cluster there is no such row, or it says 0.
  mariadb: `SELECT VERSION() AS version, (SELECT VARIABLE_VALUE FROM information_schema.GLOBAL_STATUS
    WHERE VARIABLE_NAME = 'WSREP_CLUSTER_SIZE') AS members`,
};
const membersOfCluster = 3;

/** One of a kind or a version that the framework refuses gives the error of `openDatabase`. */
export async function testServerOf(options: DatabaseOptions): Promise<TestServer> {
  const pool = await openPool({ ...options, max: 1 });
  try {
    const { rows } = await pool.use(({ query }) => query(questions[options.engine], []));
    return serverFrom(options.engine, rows[0] ?? {});
  } finally {
    await pool.close();
  }
}

/** From what the server answered. */
export function serverFrom(engine: Engine, { version, members }: Readonly<Record<string, unknown>>): TestServer {
  const isCluster = engine === "mariadb" && Number(members) >= membersOfCluster;
  return { name: isCluster ? "galera" : engine, version: /^\d+(?:\.\d+)*/.exec(String(version))?.[0] ?? "" };
}
