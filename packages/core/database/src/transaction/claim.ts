// Takes a key that only one can have, or hears that somebody else has it (RFC 16 rule 70).
import type { Engine } from "../connect/connect.ts";
import { aboutStatement } from "../trace/trace.ts";
import { DatabaseError } from "./errors.ts";
import { type Check, isKept } from "./kept.ts";
import { OnlyEnds } from "./repeat.ts";
import type { Ask } from "./sharing.ts";

export type Claimed = "new" | "there" | "busy";

/** It waited until its time was over. After any other statement, the same codes make the function run again (rule 18). */
const waited: ReadonlySet<unknown> = new Set(["55P03", 1205]);

const limit = (ms: number) => `SELECT pg_catalog.set_config('lock_timeout', '${ms}', true)`;

/** Sends an insert of one row that was checked. After "there" and "busy" it throws `OnlyEnds`, with the answer in it. */
export async function claimWith(engine: Engine, query: Ask, statement: ReturnType<Check>): Promise<Claimed> {
  const { sql, parameters } = statement;
  try {
    if (engine === "mariadb") {
      await query(`SET STATEMENT innodb_lock_wait_timeout = 2 FOR ${sql}`, parameters);
    } else {
      await aboutStatement(undefined, () => query(limit(2000), []));
      await query(sql, parameters, undefined, isKept(statement));
      // That of every other statement (rule 28).
      await aboutStatement(undefined, () => query(limit(3000), []));
    }
    return "new";
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "database.unique") {
      throw new OnlyEnds("there");
    }
    if (error instanceof DatabaseError && waited.has(error.cause?.code)) {
      throw new OnlyEnds("busy");
    }
    throw error;
  }
}
