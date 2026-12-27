// The tables of the history are split by month, so that an old month can go at once. The account of the app may not change
// a table, so a procedure that runs with the rights of the account for migrations makes the months, and nothing else.
import type { Engine } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { accessForm, literal, splitComment, splitTables, type Table } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import type { Query } from "./journal.ts";
import { RunStopped } from "./lease.ts";

/** Besides the one of now. So an app goes on for half a year if making them fails. */
export const monthsAhead = 6;
export const addMonth = "sys_add_month";

/** No account keeps its history for longer than ten years, and no app looks further ahead than one. */
const years = { back: 10, ahead: 1 };
const names = splitTables.map(({ name }) => name);

/** With what the procedure runs. */
const heads: Readonly<Record<Engine, string>> = {
  postgres:
    "LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' " +
    "SET datestyle = 'ISO' SET lock_timeout = '1s'",
  mariadb: "MODIFIES SQL DATA SQL SECURITY DEFINER",
};
/**
 * What stands between AS and the end. It gives up after a second, because everybody else who comes to the table waits
 * behind it. Two at once make a month only once: the second one waits, and then finds it.
 */
const bodies: Readonly<Record<Engine, string>> = {
  // The head stands in it too: whether a database has this procedure is seen by the body alone.
  postgres: `
-- ${heads.postgres}
DECLARE
  of_split text := (jsonb_build_object(${splitTables.map(({ name, column }) => `'${name}', '${column}'`).join(", ")})) ->> of_table;
  from_day date;
  to_day date;
  part text;
  rest text := of_table || '_rest';
  bounds text;
BEGIN
  -- Compared as it came: a day before Christ has the same name of a month as one of ours.
  IF of_split IS NULL OR of_day IS NULL OR of_day < current_date - interval '${years.back} years'
    OR of_day > current_date + interval '${years.ahead} year' THEN
    RAISE EXCEPTION 'This is no month of the history that can be made.' USING ERRCODE = '22023';
  END IF;
  from_day := date_trunc('month', of_day)::date;
  to_day := (from_day + interval '1 month')::date;
  part := of_table || to_char(from_day, '_YYYYMM');
  PERFORM pg_advisory_xact_lock(hashtext('${addMonth}'));
  -- Not with to_regclass: it answers from what this connection remembers, and somebody may have made it during the wait.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = part) THEN
    RETURN;
  END IF;
  bounds := format('%I >= %L AND %I < %L', of_split, from_day || ' 00:00:00+00', of_split, to_day || ' 00:00:00+00');
  -- First of all, so that no row of this month arrives while they move.
  EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', rest);
  EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING DEFAULTS)', part, of_table);
  EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING *) INSERT INTO public.%I SELECT * FROM gone',
    rest, bounds, part);
  EXECUTE format('ALTER TABLE public.%I ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)',
    of_table, part, from_day || ' 00:00:00+00', to_day || ' 00:00:00+00');
END`,
  // A part holds all that is before its end and in no part before it. So a month divides the part that holds it.
  mariadb: `BEGIN
  -- ${heads.mariadb}
  DECLARE from_day date DEFAULT CAST(DATE_FORMAT(of_day, '%Y-%m-01') AS date);
  DECLARE part varchar(64) DEFAULT CONCAT('p', DATE_FORMAT(from_day, '%Y%m'));
  DECLARE own_lock varchar(64) DEFAULT CONCAT('${addMonth} ', MD5(DATABASE()));
  DECLARE holding varchar(64);
  DECLARE its_end varchar(64);
  DECLARE usual_wait int unsigned DEFAULT @@SESSION.lock_wait_timeout;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    SET SESSION lock_wait_timeout = usual_wait;
    DO RELEASE_LOCK(own_lock);
    RESIGNAL;
  END;
  IF of_table IS NULL OR from_day IS NULL OR BINARY of_table NOT IN (${names.map((name) => `'${name}'`).join(", ")})
    OR of_day < UTC_DATE() - INTERVAL ${years.back} YEAR OR of_day > UTC_DATE() + INTERVAL ${years.ahead} YEAR THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This is no month of the history that can be made.';
  END IF;
  IF GET_LOCK(own_lock, 1) IS NOT TRUE THEN
    SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO = 1205, MESSAGE_TEXT = 'Somebody else makes a month.';
  END IF;
  SELECT partition_name, partition_description INTO holding, its_end FROM information_schema.partitions
    WHERE table_schema = DATABASE() AND table_name = of_table
      AND (partition_description = 'MAXVALUE' OR SUBSTRING(partition_description, 2, 10) > CAST(from_day AS char))
    ORDER BY partition_ordinal_position LIMIT 1;
  IF holding <> part THEN
    -- Whoever divides a part and gives up has waited three times for the table, and everybody else behind it. So a change of
    -- nothing finds out first whether somebody reads for long. The division waits too, for those who save in between.
    SET SESSION lock_wait_timeout = 1;
    EXECUTE IMMEDIATE CONCAT('ALTER TABLE \`', of_table, '\` COMMENT = ''${splitComment}''');
    EXECUTE IMMEDIATE CONCAT('ALTER TABLE \`', of_table, '\` REORGANIZE PARTITION \`', holding, '\` INTO (PARTITION \`',
      part, '\` VALUES LESS THAN (''', from_day + INTERVAL 1 MONTH, '''), PARTITION \`', holding,
      '\` VALUES LESS THAN (', its_end, '))');
    SET SESSION lock_wait_timeout = usual_wait;
  END IF;
  DO RELEASE_LOCK(own_lock);
END`,
};

const making: Readonly<Record<Engine, string>> = {
  postgres:
    `CREATE OR REPLACE PROCEDURE ${addMonth}(of_table text, of_day date) ${heads.postgres} ` +
    `AS ${literal("postgres", bodies.postgres)}`,
  mariadb:
    `CREATE OR REPLACE PROCEDURE ${addMonth}(of_table varchar(64), of_day date) ${heads.mariadb} ` + bodies.mariadb,
};
const present: Readonly<Record<Engine, string>> = {
  postgres: `SELECT p.prosrc AS body FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname = '${addMonth}'`,
  mariadb: `SELECT routine_definition AS body FROM information_schema.routines
    WHERE routine_schema = DATABASE() AND routine_name = '${addMonth}'`,
};

const isSplit: Readonly<Record<Engine, string>> = {
  postgres: `SELECT c.relkind = 'p' AS split FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relname = 'sys_commit'`,
  mariadb: `SELECT create_options LIKE '%partitioned%' AS split FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = 'sys_commit'`,
};

/** Tables of the framework that got columns before the first release, each with one of those. */
const grown: Readonly<Record<string, string>> = {
  sys_process: "plan",
  sys_directory: "placement",
  sys_token_key: "made_at",
  sys_access: "form",
};
const schemas: Readonly<Record<Engine, string>> = { postgres: "current_schema()", mariadb: "DATABASE()" };
// Each table by its fixed name. MariaDB took many times as long when one question compared the names of tables and columns with each
// other, and servers that started together held each other up until none was in time.
const columnsOf = (engine: Engine): string =>
  Object.keys(grown)
    .map(
      (table) => `SELECT table_name AS name, column_name AS col FROM information_schema.columns
        WHERE table_schema = ${schemas[engine]} AND table_name = '${table}'`,
    )
    .join(" UNION ALL ");

/** The first of these tables that is there without its column. */
async function withoutColumn(
  query: Query,
  engine: Engine,
): Promise<{ readonly table?: string | undefined; readonly hasRoles: boolean }> {
  const { rows } = await query(columnsOf(engine), []);
  const table = Object.entries(grown).find(([table, column]) => {
    const columns = rows.filter(({ name }) => name === table).map(({ col }) => col);
    return columns.length > 0 && !columns.includes(column);
  })?.[0];
  return { table, hasRoles: rows.some(({ name }) => name === "sys_access") };
}

/** Roles that this release does not know under these names. Nobody may get a role of the app through an old meaning of a name. */
async function otherAccess(query: Query, isThere: boolean): Promise<MigrationProblem | undefined> {
  if (!isThere) {
    return undefined;
  }
  const { rows } = await query(`SELECT form FROM sys_access WHERE form <> ${accessForm} LIMIT 1`, []);
  return rows.length === 0
    ? undefined
    : {
        code: "migration.release_too_old",
        message: "The roles of the members in this database were written by another release, and mean something else.",
        where: [{ place: "table sys_access" }],
        fix: "Start a newer release, or go back to a backup.",
      };
}

/**
 * What is wrong with a database from before the first release: its history was made in one piece, or a table of the
 * framework has not all columns. No migration changes these tables yet, and each change would fail in it. Or its roles were
 * written by a release that calls them something else.
 */
export async function madeBefore(query: Query, engine: Engine): Promise<MigrationProblem | undefined> {
  const [history] = (await query(isSplit[engine], [])).rows;
  const other = await withoutColumn(query, engine);
  const table = history === undefined || history.split ? other.table : "sys_commit";
  return table === undefined
    ? otherAccess(query, other.hasRoles)
    : {
        code: "migration.unknown_version",
        message: `This database was made before the first release, and its table ${table} has another form now.`,
        where: [{ place: `table ${table}` }],
        fix: 'Make an empty database, name it in the settings, and run "migrate expand". Nothing is moved over.',
      };
}

/** Makes the procedure, or brings it to this release. `to` is the account of the app, as it stands in a statement. */
export async function makeProcedure(query: Query, engine: Engine, to: string | undefined): Promise<void> {
  const name = engine === "postgres" ? `${addMonth}(text, date)` : addMonth;
  try {
    const { rows } = await query(present[engine], []);
    // MariaDB takes the right to call it away from everybody when it is replaced.
    if (rows.length !== 1 || rows[0]?.body !== bodies[engine]) {
      await query(making[engine], []);
    }
    if (engine === "postgres") {
      // Everybody may call a new one. Also after a run that was killed right behind the statement above.
      await query(`REVOKE ALL ON PROCEDURE ${name} FROM PUBLIC`, []);
    }
    if (to !== undefined) {
      await query(`GRANT EXECUTE ON PROCEDURE ${name} TO ${to}`, []);
    }
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "database.failed") {
      throw new RunStopped({
        code: "migration.not_allowed",
        message: `This account may not make the procedure ${addMonth}, or not let the account of the app call it.`,
        where: [{ place: `procedure ${addMonth}` }],
        fix: 'Give the account for migrations all rights in this database "WITH GRANT OPTION".',
      });
    }
    throw error;
  }
}

/** The month of now and those ahead, by the clock of the database. A month that is there stays as it is. */
export async function makeMonths(query: Query, engine: Engine, { name }: Pick<Table, "name">): Promise<void> {
  const month = {
    postgres: (ahead: number) =>
      `(date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') + interval '${ahead} months')::date`,
    mariadb: (ahead: number) => `CAST(DATE_FORMAT(UTC_DATE(), '%Y-%m-01') AS date) + INTERVAL ${ahead} MONTH`,
  }[engine];
  for (let ahead = 0; ahead <= monthsAhead; ahead += 1) {
    await query(`CALL ${addMonth}('${name}', ${month(ahead)})`, []);
  }
}
