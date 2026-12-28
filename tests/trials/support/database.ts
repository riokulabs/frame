// The database of a trial, and all SQL with which a trial looks at it. It never asks the app, so both can be compared.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { Container, ContainerWanted, Ended, TrialContainers } from "./containers.ts";
import { podman } from "./containers.ts";
import type { StoredState } from "./lists.ts";

export type Engine = "postgres" | "mariadb";
export const engines: readonly Engine[] = ["postgres", "mariadb"];

/** The same versions as in the tests of this repository. */
const kinds = {
  postgres: {
    image: "docker.io/library/postgres@sha256:f9a7b9ebf6f56201f949db745e47bc423c0f0f8294bafe991cc10bf74b029657",
    port: 5432,
    accounts: "database-accounts.sh",
    password: "POSTGRES_PASSWORD",
    command: ["postgres"],
    losesLast: ["-c", "synchronous_commit=off"],
    client:
      'exec psql --host=127.0.0.1 --username=postgres --dbname="$1" --no-psqlrc --quiet --no-align --tuples-only -v ON_ERROR_STOP=1',
  },
  mariadb: {
    image: "docker.io/library/mariadb@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8",
    port: 3306,
    accounts: "database-accounts.mariadb.sh",
    password: "MARIADB_ROOT_PASSWORD",
    // It names whoever is connected by address.
    command: ["mariadbd", "--skip-name-resolve"],
    losesLast: ["--innodb-flush-log-at-trx-commit=0"],
    client:
      'exec mariadb --host=127.0.0.1 --user=root --password="$MARIADB_ROOT_PASSWORD" --database="$1" --skip-ssl --batch --raw --skip-column-names',
  },
} as const;

const name = "trial";
const newPassword = () => randomBytes(24).toString("hex");

/** The history also has the member that asks, who is no record of the trial. A record that is gone still has its row here. */
const ofTheTrial = `WHERE record IN (SELECT id FROM sys_record
  WHERE collection IN ('app.col_customer', 'app.col_project', 'app.col_invoice'))`;

/** Each gives one JSON for each row. `ip` is that of the server that was killed. */
const questions = {
  postgres: {
    version: "SELECT json_build_object('version', current_setting('server_version'))",
    saving: `SELECT json_build_object('name', name, 'value', setting) FROM pg_settings
      WHERE name IN ('fsync', 'full_page_writes', 'synchronous_commit') ORDER BY name`,
    rows: (table: string, fields: readonly string[]) =>
      `SELECT json_build_object(${fields.map((field) => `'${field}', ${field}`).join(", ")}) FROM ${table}`,
    history: `SELECT json_build_object('record', record, 'version', version, 'at', (extract(epoch FROM at) * 1000)::bigint)
      FROM sys_change ${ofTheTrial} ORDER BY at`,
    left: (ip: string) => `SELECT json_build_object(
        'connections', count(*), 'transactions', count(xact_start),
        'locks', (SELECT count(*) FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE client_addr = '${ip}'))
      FROM pg_stat_activity WHERE client_addr = '${ip}'`,
  },
  mariadb: {
    version: "SELECT JSON_OBJECT('version', VERSION())",
    saving: `SELECT JSON_OBJECT('name', LOWER(variable_name), 'value', variable_value) FROM information_schema.global_variables
      WHERE variable_name IN ('innodb_flush_log_at_trx_commit', 'innodb_doublewrite', 'sync_binlog') ORDER BY variable_name`,
    rows: (table: string, fields: readonly string[]) =>
      `SELECT JSON_OBJECT(${fields.map((field) => `'${field}', ${field}`).join(", ")}) FROM ${table}`,
    history: `SELECT JSON_OBJECT('record', record, 'version', version,
        'at', TIMESTAMPDIFF(MICROSECOND, '1970-01-01', at) DIV 1000) FROM sys_change ${ofTheTrial} ORDER BY at`,
    left: (ip: string) => `SELECT JSON_OBJECT(
        'connections', COUNT(*), 'transactions', COUNT(trx_id), 'locks', COALESCE(SUM(trx_rows_locked), 0))
      FROM information_schema.processlist LEFT JOIN information_schema.innodb_trx ON trx_mysql_thread_id = id
      WHERE host LIKE '${ip}:%'`,
  },
} as const;

const timesIn = {
  postgres: `SELECT json_build_object('table', c.relname, 'column', a.attname) FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attgenerated = '' AND a.atttypid = 'timestamptz'::regtype`,
  mariadb: `SELECT JSON_OBJECT('table', table_name, 'column', column_name) FROM information_schema.columns
    WHERE table_schema = DATABASE() AND data_type = 'datetime' AND is_generated = 'NEVER'`,
} as const;

export interface WhatIsLeft {
  readonly connections: number;
  readonly transactions: number;
  readonly locks: number;
}
interface JobRow {
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly code: string | null;
}

export class TrialDatabase {
  readonly engine: Engine;
  readonly #container: Container;
  /** What an app has to know to open it. */
  readonly settings: Readonly<Record<string, string>>;

  constructor(engine: Engine, container: Container, passwords: { readonly app: string; readonly migrations: string }) {
    this.engine = engine;
    this.#container = container;
    this.settings = {
      APP__CORE__DATABASE_ENGINE: engine,
      APP__CORE__DATABASE_HOST: container.address,
      APP__CORE__DATABASE_PORT: String(kinds[engine].port),
      APP__CORE__DATABASE_NAME: name,
      APP__CORE__DATABASE_USER: "app",
      APP__CORE__DATABASE_PASSWORD: "env:DATABASE_APP_PASSWORD",
      APP__CORE__DATABASE_MIGRATION_USER: "migrations",
      APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:DATABASE_MIGRATION_PASSWORD",
      APP__CORE__DATABASE_TLS: "false",
      DATABASE_APP_PASSWORD: passwords.app,
      DATABASE_MIGRATION_PASSWORD: passwords.migrations,
    };
  }

  /** The client in the container of the database, as the owner of the server. */
  async #ask(statement: string, database: string = name): Promise<Ended> {
    const { client } = kinds[this.engine];
    return podman(
      ["exec", "--interactive", this.#container.name, "sh", "-c", client, "sh", database],
      `${statement};\n`,
    );
  }

  /** What the client prints for some SQL of the trial itself. */
  async run(statements: string, database: string = name): Promise<string> {
    const { code, output, errors } = await this.#ask(statements, database);
    if (code !== 0) {
      throw new Error(`The database refused something of the trial: ${errors.trim()}`);
    }
    return output.trim();
  }

  async #rows<Row>(statement: string): Promise<Row[]> {
    const { code, output, errors } = await this.#ask(statement);
    if (code !== 0) {
      throw new Error(`The database refused a question of the trial: ${errors.trim()}`);
    }
    return output
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));
  }

  /** The image starts another server first, which has no network. */
  async untilReady(): Promise<string> {
    const end = Date.now() + 90_000;
    for (;;) {
      const { code, output, errors } = await this.#ask(questions[this.engine].version);
      if (code === 0) {
        return `${this.engine} ${JSON.parse(output).version}`;
      }
      if (Date.now() > end) {
        throw new Error(`The database did not answer within 90 seconds: ${errors.trim()}`);
      }
      await pause(500);
    }
  }

  /** The settings that say whether a confirmed change survives a crash, as the server has them now. */
  async howItSaves(): Promise<string> {
    const all = await this.#rows<{ name: string; value: string }>(questions[this.engine].saving);
    return all.map(({ name: setting, value }) => `${setting}=${value}`).join(", ");
  }

  async leftOf(address: string): Promise<WhatIsLeft> {
    const [left] = await this.#rows<Record<keyof WhatIsLeft, number | string>>(questions[this.engine].left(address));
    const { connections = 0, transactions = 0, locks = 0 } = left ?? {};
    return { connections: Number(connections), transactions: Number(transactions), locks: Number(locks) };
  }

  /** Of whatever state. A job that has ended well has no row. */
  async jobs(): Promise<StoredState["jobs"]> {
    const all = await this.#rows<JobRow>(questions[this.engine].rows("sys_job", ["id", "name", "state", "code"]));
    return all.map(({ code, ...job }) => ({ ...job, ...(code !== null && { code }) }));
  }

  async stored(): Promise<Omit<StoredState, "countedByApp">> {
    const { rows, history } = questions[this.engine];
    return {
      customers: await this.#rows(rows("customer", ["id", "version", "name"])),
      projects: await this.#rows(rows("project", ["id", "version", "name"])),
      invoices: (
        await this.#rows<{ id: string; version: number; project_id: string; status: string }>(
          rows("invoice", ["id", "version", "project_id", "status"]),
        )
      ).map(({ project_id: project, status, ...invoice }) => ({
        ...invoice,
        project,
        status: status.replace(/^st_/u, ""),
      })),
      history: await this.#rows(history),
      jobs: await this.jobs(),
    };
  }

  /** For a trial of the counting itself: a customer that was confirmed and that no project names is gone. */
  async loseCustomer(): Promise<void> {
    const one = "SELECT MIN(name) AS name FROM customer WHERE id NOT IN (SELECT customer_id FROM project)";
    const { code, errors } = await this.#ask(
      `DELETE FROM customer WHERE name = (SELECT name FROM (${one}) AS first_one)`,
    );
    if (code !== 0) {
      throw new Error(`No customer could be taken away: ${errors.trim()}`);
    }
  }

  /** Runs SQL as the owner of the server. */
  async change(statements: string): Promise<void> {
    const { code, errors } = await this.#ask(statements);
    if (code !== 0) {
      throw new Error(`The database refused a change: ${errors.trim()}`);
    }
  }

  /**
   * Moves every time in every table. What runs out, such as a token, a key for a repeated request or the trash, then counts as long as it
   * did when the database was `ms` younger.
   */
  async moveTimes(ms: number): Promise<void> {
    const columns = await this.#rows<{ table: string; column: string }>(timesIn[this.engine]);
    const tables = Map.groupBy(columns, ({ table }) => table);
    const changes = [...tables].map(([table, all]) =>
      this.engine === "postgres"
        ? `UPDATE "${table}" SET ${all.map(({ column }) => `"${column}" = "${column}" + interval '${ms} milliseconds'`).join(", ")}`
        : `UPDATE \`${table}\` SET ${all.map(({ column }) => `\`${column}\` = \`${column}\` + INTERVAL ${ms} * 1000 MICROSECOND`).join(", ")}`,
    );
    await this.change(changes.join(";\n"));
  }

  /** All of it as SQL, for whoever looks for the reason of a failure. */
  async copy(): Promise<string> {
    const program =
      this.engine === "postgres"
        ? "pg_dump --username=postgres"
        : 'mariadb-dump --routines --user=root --password="$MARIADB_ROOT_PASSWORD"';
    return (await podman(["exec", this.#container.name, "sh", "-c", `${program} ${name}`])).output;
  }
}

/** As a small company would have it. */
const small = { processors: 2, memory: "1536m" };

export interface DatabaseWanted extends Pick<ContainerWanted, "processors" | "boundTo" | "memory" | "isKept"> {
  /** A planted fault: it says that a change is saved while it has it only in its own memory. */
  readonly losesLast?: true;
}

/** Its files are on the disk. `app` is the folder of the app. */
export async function startDatabase(
  containers: TrialContainers,
  engine: Engine,
  app: string,
  { losesLast, ...size }: Partial<DatabaseWanted> = {},
) {
  const { image, accounts, password, command, losesLast: careless } = kinds[engine];
  const passwords = { app: newPassword(), migrations: newPassword() };
  const container = containers.start({
    ...{ name: "database", image, command: [...command, ...(losesLast ? careless : [])] },
    ...{ ...small, ...size },
    environment: {
      [password]: newPassword(),
      DATABASE_NAME: name,
      DATABASE_APP_PASSWORD: passwords.app,
      DATABASE_MIGRATION_PASSWORD: passwords.migrations,
      // Some examples have an account for their tests too.
      ...{ DATABASE_TESTS_NAME: "tests", DATABASE_TESTS_PASSWORD: newPassword() },
    },
    volumes: [`${join(app, accounts)}:/docker-entrypoint-initdb.d/accounts.sh:ro`],
  });
  const database = new TrialDatabase(engine, container, passwords);
  return { database, container, version: await database.untilReady() };
}
