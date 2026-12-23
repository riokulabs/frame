import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const question = {
  postgres:
    "SELECT current_user AS account, current_database() AS name, current_setting('work_mem') AS memory, " +
    "current_setting('application_name') AS app",
  mariadb: "SELECT SUBSTRING_INDEX(CURRENT_USER(), '@', 1) AS account, DATABASE() AS name",
};

/** Opens the database in a program of its own, because a driver may read the environment when it is loaded. */
async function askFrom(environment: Record<string, string>, options: DatabaseOptions, password: string | undefined) {
  const program = `
    import { openPool } from ${JSON.stringify(fileURLToPath(import.meta.resolve("../../src/connect/connect.ts")))};
    const { password, ...options } = JSON.parse(process.env.TEST_OPTIONS);
    const given = password === undefined ? {} : { password: { reveal: () => password } };
    try {
      const pool = await openPool({ ...options, ...given });
      const { rows } = await pool.use(({ query }) => query(${JSON.stringify(question[options.engine])}, []));
      await pool.close();
      console.log(JSON.stringify(rows[0]));
    } catch (error) {
      console.log(JSON.stringify(error.code));
    }`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", program], {
    env: { ...environment, TEST_OPTIONS: JSON.stringify({ ...options, password }) },
    timeout: 20_000,
  });
  return JSON.parse(stdout);
}

/** Everything that a driver looks for on a computer, and each of it wrong but the password. */
async function strangeComputer(t: TestContext, { host, port, name, user }: DatabaseOptions, password: string) {
  const home = await mkdtemp(join(tmpdir(), "settings-"));
  t.after(() => rm(home, { recursive: true }));
  const file = join(home, ".pgpass");
  await writeFile(file, `${host}:${port}:${name}:${user}:${password}\n`, { mode: 0o600 });
  return {
    ...{ HOME: home, PGPASSFILE: file, PGPASSWORD: password },
    ...{
      PGHOST: "127.0.0.9",
      PGPORT: "1",
      PGUSER: "nobody",
      PGDATABASE: "nothing",
      USER: "nobody",
      USERNAME: "nobody",
    },
    ...{ PGSSLMODE: "no-verify", PGSSLNEGOTIATION: "direct", PGCONNECT_TIMEOUT: "1" },
    ...{ PGOPTIONS: "-c work_mem=77MB", PGAPPNAME: "strange", PGREPLICATION: "database", PGCLIENTENCODING: "LATIN1" },
  };
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 42: nothing comes from the environment or from files of the computer`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const password = options.password?.reveal() ?? "";
    const strange = await strangeComputer(t, options, password);
    const expected = {
      postgres: { account: "postgres", name: options.name, memory: "4MB", app: "" },
      mariadb: { account: "root", name: options.name },
    };
    assert.deepEqual(await askFrom(strange, options, password), expected[engine]);
    // The right password stands in PGPASSWORD and in the password file.
    assert.equal(await askFrom(strange, options, undefined), "database.unavailable");
    // PGSSLMODE says that no certificate is checked.
    assert.equal(await askFrom(strange, { ...options, tls: { ca: "" } }, password), "database.unavailable");
  });
}
