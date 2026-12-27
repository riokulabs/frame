// Empties one month of one table of the history, in one step. The account of the app may not empty a table, so a procedure does it,
// and it refuses every month that is not old: an error in the app, or somebody with its password, takes no young one away. That holds
// if the migrations have an account of their own. Of each
// table, one month goes in a night, also with many servers: whoever set a wrong time sees it before a year is gone.
import type { Engine } from "../connect/connect.ts";
import { splitTables } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { heads, type Procedure } from "./procedures.ts";

/** The last day of the month is at least so long ago. No app can keep its history for a shorter time. */
export const youngestDays = 30;
const names = splitTables.map(({ name }) => `'${name}'`).join(", ");

/** For the next one of the same table. Less than a day, so that it can go each night a little earlier. */
const pauseHours = 20;
/** What the procedure says when one of this table went already. A month that waits is no problem. */
const tooSoon: Readonly<Record<Engine, string | number>> = { postgres: "55000", mariadb: 45020 };
const tooSoonText = "Another month of this table was emptied a short time ago.";

export const isTooSoon = (error: unknown, engine: Engine): boolean =>
  error instanceof DatabaseError && error.cause?.code === tooSoon[engine];

/** A month that is empty, or not there, changes nothing. */
export const emptyingMonth: Procedure = {
  name: "sys_empty_month",
  bodies: {
    postgres: `
-- ${heads.postgres}
DECLARE
  next_month date;
  part text;
  is_full boolean;
BEGIN
  -- Compared as it came: a day before Christ has the same name of a month as one of ours.
  IF of_table IS NULL OR of_table NOT IN (${names}) OR of_day IS NULL OR of_day < date '0001-01-01'
    OR of_day > current_date THEN
    RAISE EXCEPTION 'This is no month of the history that can be emptied.' USING ERRCODE = '22023';
  END IF;
  next_month := (date_trunc('month', of_day) + interval '1 month')::date;
  IF next_month - 1 > current_date - ${youngestDays} THEN
    RAISE EXCEPTION 'This month of the history is too young to be emptied.' USING ERRCODE = '22023';
  END IF;
  part := of_table || to_char(of_day, '_YYYYMM');
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = part AND c.relispartition) THEN
    RETURN;
  END IF;
  -- Before anything else, so that two at once never each hold what the other one waits for. The second then finds it empty.
  EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', part);
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', part) INTO is_full;
  IF NOT is_full THEN
    RETURN;
  END IF;
  -- Of two servers at once, the second one waits here and then sees the first. A time in the future is from a wrong clock.
  INSERT INTO public.sys_emptied AS e (split, month, at) VALUES (of_table, date_trunc('month', of_day)::date, clock_timestamp())
    ON CONFLICT (split) DO UPDATE SET month = excluded.month, at = excluded.at
    WHERE e.at <= clock_timestamp() - interval '${pauseHours} hours' OR e.at > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION '${tooSoonText}' USING ERRCODE = '${tooSoon.postgres}';
  END IF;
  EXECUTE format('TRUNCATE TABLE public.%I', part);
END`,
    // A part holds all that is before its end and in no part before it, so nothing in it is younger than its name says.
    mariadb: `BEGIN
  -- ${heads.mariadb}
  DECLARE next_month date DEFAULT CAST(DATE_FORMAT(of_day, '%Y-%m-01') AS date) + INTERVAL 1 MONTH;
  DECLARE part varchar(64) DEFAULT CONCAT('p', DATE_FORMAT(of_day, '%Y%m'));
  DECLARE usual_wait int unsigned DEFAULT @@SESSION.lock_wait_timeout;
  DECLARE now_at datetime(3);
  DECLARE last_month date;
  DECLARE last_at datetime(3);
  DECLARE is_written boolean DEFAULT FALSE;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    SET SESSION lock_wait_timeout = usual_wait;
    -- Nothing went, for example because a backup holds the table. So the next try may come soon.
    IF is_written THEN
      UPDATE sys_emptied e SET e.month = last_month, e.at = last_at WHERE e.split = of_table AND e.at = now_at;
      COMMIT;
    ELSE
      ROLLBACK;
    END IF;
    RESIGNAL;
  END;
  -- Every account may set the clock of its connection, and all below goes by it. Where the server allows that to nobody, it is
  -- right already, and this fails.
  BEGIN
    DECLARE CONTINUE HANDLER FOR SQLEXCEPTION BEGIN END;
    SET SESSION timestamp = DEFAULT;
  END;
  IF of_table IS NULL OR next_month IS NULL OR BINARY of_table NOT IN (${names}) OR of_day > UTC_DATE() THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This is no month of the history that can be emptied.';
  END IF;
  IF next_month - INTERVAL 1 DAY > UTC_DATE() - INTERVAL ${youngestDays} DAY THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This month of the history is too young to be emptied.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.partitions
    WHERE table_schema = DATABASE() AND table_name = of_table AND partition_name = part) THEN
    EXECUTE IMMEDIATE CONCAT('SELECT EXISTS (SELECT 1 FROM \`', of_table, '\` PARTITION (\`', part, '\`)) INTO @sys_is_full');
    IF @sys_is_full THEN
      -- Its own, so that the lock holds from the look to the writing, also for whoever calls this without one.
      START TRANSACTION;
      -- Not with IGNORE: that takes a weaker lock on a row that is there, and two at once would hold each other up.
      INSERT INTO sys_emptied (split, month, at) VALUES (of_table, of_day, '1970-01-01 00:00:00')
        ON DUPLICATE KEY UPDATE split = of_table;
      SELECT e.month, e.at INTO last_month, last_at FROM sys_emptied e WHERE e.split = of_table FOR UPDATE;
      -- The time after the wait. One from before it would be older than that of the other server.
      SET now_at = UTC_TIMESTAMP(3);
      -- Of two servers at once, the second one has waited and sees the first. A time in the future is from a wrong clock.
      IF last_at > now_at - INTERVAL ${pauseHours} HOUR AND last_at <= now_at THEN
        SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = ${tooSoon.mariadb}, MESSAGE_TEXT = '${tooSoonText}';
      END IF;
      -- First, and for good: emptying ends the transaction and gives the lock back.
      UPDATE sys_emptied e SET e.month = next_month - INTERVAL 1 MONTH, e.at = now_at WHERE e.split = of_table;
      COMMIT;
      SET is_written = TRUE;
      SET SESSION lock_wait_timeout = 1;
      EXECUTE IMMEDIATE CONCAT('ALTER TABLE \`', of_table, '\` TRUNCATE PARTITION \`', part, '\`');
      SET SESSION lock_wait_timeout = usual_wait;
    END IF;
  END IF;
END`,
  },
};
