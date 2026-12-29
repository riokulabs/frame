// Makes the rules of a migration binding, once no older release runs any more (RFC 19 rules 4, 9, 48, 64 and 65).
import type { Engine } from "../connect/connect.ts";
import { keyName, quoted } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { type Finished, type LongTask, type Run, type Task, takeTurn } from "./carry-out.ts";
import { changeOf, dropInvalid, type SqlStep, unlessTooSlow } from "./change-tables.ts";
import { type Find, findRecords } from "./find-records.ts";
import { hasKey, type Query } from "./journal.ts";
import { forServer } from "./room.ts";
import type { About, Step } from "./steps.ts";

type One = Finished[number];
type NewKey = Extract<About, { key: unknown }>;
type NewRule = Extract<About, { name: string }>;

/** What the servers say about a record that breaks the rule: it has no value, or that of another one. */
const brokenBy: ReadonlySet<unknown> = new Set(["23502", "23514", "23505", 1048, 1062, 1138, 1265]);
const isBroken = (error: unknown) => error instanceof DatabaseError && brokenBy.has(error.cause?.code);

/** `steps` are all of contracting: a record that breaks a rule is looked for with the same question as before the first step. */
export function bindingTask(run: Run, one: One, step: SqlStep, steps: readonly Step[]): Task | LongTask {
  const { about, name } = step;
  if (about?.does === "require") {
    const find = findFor(steps, `find-empty ${name.replace("require ", "")}`);
    return {
      name,
      run: (query) =>
        unlessTooSlow(name, async () =>
          makeRequired(query, run.engine, about, await forServer(query, run.engine, step.sql, about), () =>
            refuse(query, one, find),
          ),
        ),
    };
  }
  if (about?.does === "add-index" && about.key.kind === "uq") {
    return addUnique(run, one, step, about, findFor(steps, `find-repeated ${about.key.name}`));
  }
  return changeOf(run, step);
}

const findFor = (steps: readonly Step[], name: string) =>
  steps.filter((step): step is Find => step.kind === "find" && step.name === name);

/** Names the records. If there are none any more, somebody has corrected them, and the next run tries it again. */
const refuse = (query: Query, one: One, finds: readonly Find[]) =>
  findRecords(one, finds).walk((work) => work(query), undefined);

/**
 * PostgreSQL would look at every record while nobody may write. So a check that counts only for new values comes first, then a
 * look while others write, and then the rule itself, which believes the check. A run can have ended after any of them.
 */
export async function makeRequired(
  query: Query,
  engine: Engine,
  { table, name }: NewRule,
  sql: readonly string[],
  refused: () => Promise<void>,
): Promise<void> {
  const check = keyName("ck", table.name, [name]);
  const isChecked = () => hasKey(query, engine, "fk", table.name, check);
  const dropCheck = async () => {
    if (engine === "postgres" && (await isChecked())) {
      await query(`ALTER TABLE ${quoted(engine, table.name)} DROP CONSTRAINT ${quoted(engine, check)}`, []);
    }
  };
  if (await hasKey(query, engine, "required", table.name, name)) {
    await dropCheck();
    return;
  }
  const missing = engine === "postgres" && (await isChecked()) ? sql.slice(1) : sql;
  try {
    for (const statement of missing) {
      await query(statement, []);
    }
  } catch (error) {
    if (isBroken(error)) {
      await dropCheck();
      await refused();
    }
    throw error;
  }
}

/**
 * PostgreSQL builds the index while others write, and may wait long for them. The constraint then takes the table for itself for a
 * moment, so it waits shortly and is tried often. It takes over the index that is there, and no try builds it again.
 */
function addUnique(run: Run, one: One, { name, sql }: SqlStep, about: NewKey, finds: readonly Find[]): LongTask {
  const { engine } = run;
  const { table, key } = about;
  const [build = "", constrain] = sql;
  return {
    name,
    async walk() {
      await takeTurn(run, { name, isQuiet: engine === "postgres" }, async (query) => {
        await dropInvalid(query, engine, about);
        if (await hasKey(query, engine, "ix", table.name, key.name)) {
          return;
        }
        try {
          await unlessTooSlow(name, () => query(build, []));
        } catch (error) {
          if (isBroken(error)) {
            await dropInvalid(query, engine, about);
            await refuse(query, one, finds);
          }
          throw error;
        }
      });
      if (constrain !== undefined) {
        await takeTurn(run, { name }, async (query) => {
          if (!(await hasKey(query, engine, "fk", table.name, key.name))) {
            await query(constrain, []);
          }
        });
      }
    },
  };
}
