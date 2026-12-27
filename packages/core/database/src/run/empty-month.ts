// Empties one month of one table of the history, in one step. The account of the app may not empty a table, so a procedure does it,
// and it refuses every month that is not old: an error in the app, or somebody with its password, takes no young one away.
import { splitTables } from "../tables/tables.ts";
import { heads, type Procedure } from "./procedures.ts";

/** The last day of the month is at least so long ago. No app can keep its history for a shorter time. */
export const youngestDays = 30;
const names = splitTables.map(({ name }) => `'${name}'`).join(", ");

/** A month that is not there counts as empty. */
export const emptyingMonth: Procedure = {
  name: "sys_empty_month",
  bodies: {
    postgres: `
-- ${heads.postgres}
DECLARE
  next_month date;
  part text;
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
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = part AND c.relispartition) THEN
    EXECUTE format('TRUNCATE TABLE public.%I', part);
  END IF;
END`,
    // A part holds all that is before its end and in no part before it, so nothing in it is younger than its name says.
    mariadb: `BEGIN
  -- ${heads.mariadb}
  DECLARE next_month date DEFAULT CAST(DATE_FORMAT(of_day, '%Y-%m-01') AS date) + INTERVAL 1 MONTH;
  DECLARE part varchar(64) DEFAULT CONCAT('p', DATE_FORMAT(of_day, '%Y%m'));
  DECLARE usual_wait int unsigned DEFAULT @@SESSION.lock_wait_timeout;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    SET SESSION lock_wait_timeout = usual_wait;
    RESIGNAL;
  END;
  IF of_table IS NULL OR next_month IS NULL OR BINARY of_table NOT IN (${names}) OR of_day > UTC_DATE() THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This is no month of the history that can be emptied.';
  END IF;
  IF next_month - INTERVAL 1 DAY > UTC_DATE() - INTERVAL ${youngestDays} DAY THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This month of the history is too young to be emptied.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.partitions
    WHERE table_schema = DATABASE() AND table_name = of_table AND partition_name = part) THEN
    SET SESSION lock_wait_timeout = 1;
    EXECUTE IMMEDIATE CONCAT('ALTER TABLE \`', of_table, '\` TRUNCATE PARTITION \`', part, '\`');
    SET SESSION lock_wait_timeout = usual_wait;
  END IF;
END`,
  },
};
