// Looks for records that break a rule which becomes binding (RFC 19 rules 43 and 48).
import type { Finished, LongTask } from "./carry-out.ts";
import { RunStopped } from "./lease.ts";
import type { Step } from "./steps.ts";

export type Find = Extract<Step, { kind: "find" }>;
/** An error names this many of them at most. */
const most = 20;

const breaks = { empty: "is empty", repeated: "has the value of another record", broken: "points to no record" };
const whatIn = ({ name }: Find) =>
  name.startsWith("find-empty") ? breaks.empty : name.startsWith("find-repeated") ? breaks.repeated : breaks.broken;

/** Counts all records that break a rule which becomes binding, and names a few. It never shows what is in them. */
export const findRecords = (one: Finished[number], finds: readonly Find[]): LongTask => ({
  name: "find-records",
  async walk(turn) {
    const found: string[] = [];
    const where: { place: string }[] = [];
    for (const step of finds) {
      const { rows } = await turn((query) => query(`SELECT count(*) AS number FROM (${step.sql}) AS found`, []));
      const number = Number(rows[0]?.number);
      if (number === 0) {
        continue;
      }
      found.push(`${step.column} ${whatIn(step)} (${number})`);
      const some = await turn((query) =>
        query(`${step.sql} ORDER BY r.workspace_id, r.id LIMIT ${most - where.length}`, []),
      );
      where.push(
        ...some.rows.map(({ workspace_id, id }) => ({
          place: `${step.column}: workspace ${workspace_id}, record ${id}`,
        })),
      );
    }
    if (found.length > 0) {
      throw new RunStopped({
        code: "migration.records_left",
        message: `Some records break a rule of the migration ${one.name}: ${found.join(", ")}.`,
        where: [{ file: `migrations/${one.name}.json` }, ...where],
        fix: `Correct these records, and start again. At most ${most} are named here.`,
      });
    }
  },
});
