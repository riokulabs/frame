import type { Engine, Pool } from "../../src/connect/connect.ts";

/** A call waits for a locked row for 3 seconds. In this pool only for 50 milliseconds, and on MariaDB not at all. */
export function hasty(engine: Engine, pool: Pool): Pool {
  const limit = { postgres: "'lock_timeout', '3000'", mariadb: "innodb_lock_wait_timeout = 3" }[engine];
  const shorter = { postgres: "'lock_timeout', '50'", mariadb: "innodb_lock_wait_timeout = 0" }[engine];
  return {
    ...pool,
    use: (run) =>
      pool.use(async (connection) => {
        let isShorter = false;
        const result = await run({
          ...connection,
          query(text, values) {
            isShorter ||= text.includes(limit);
            return connection.query(text.replace(limit, shorter), values);
          },
        });
        if (!isShorter) {
          throw new Error("The limit has another text now, so nothing was shortened.");
        }
        return result;
      }),
  };
}
