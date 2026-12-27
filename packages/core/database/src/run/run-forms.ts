// Expands the framework's own tables, form after form, before the migrations of the app (RFC 75 rules 6 and 9 to 12).
import type { Engine, Pool } from "../connect/connect.ts";
import { quoted, type Table } from "../tables/tables.ts";
import { carryOut, type LongTask, lineOf, type Run, type Task, takeTurn, writeAs } from "./carry-out.ts";
import { changeOf } from "./change-tables.ts";
import { formOfTables, formReached } from "./form.ts";
import { type Form, type FormStep, type KnownForms, nameOf } from "./forms.ts";
import { formOf, namesOnServer, onServer, type Query, readFormLines } from "./journal.ts";
import type { Lease } from "./lease.ts";
import * as sql from "./sql.ts";

type Means = Omit<Run, "lines" | "names">;

/** In the database with the records, once it has all tables. Gives the forms that it brought. */
export async function expandForms(means: Means, known: KnownForms): Promise<readonly Form[]> {
  const { lease, engine } = means;
  const missing = missingFrom(known, await lease.hold((query) => formOfTables(query, known.own)));
  for (const one of missing) {
    means.signal?.throwIfAborted();
    await lease.hold((query) => formReached(query, "begun", one.form));
    const run: Run = {
      ...means,
      ...(await lease.hold(async (query) => ({
        lines: await readFormLines(query),
        names: await namesOnServer(query, engine),
      }))),
    };
    await writeAs(run, [lineOf(formOf(one.form), "expand", "begin")]);
    await carryOut(
      run,
      formOf(one.form),
      "expand",
      one.expand.map((step) => taskOf(run, step)),
    );
    // Its time counts, because nobody contracts it within a day. A run that is killed behind it only has the number left to write.
    await writeAs(run, [lineOf(formOf(one.form), "expand", "end")]);
    await lease.hold((query) => formReached(query, "expanded", one.form));
  }
  return missing;
}

/** The same for the list of companies. No journal stands there, so each step looks whether it is done. */
export async function expandControlForms(means: Means, control: Pool, known: KnownForms): Promise<void> {
  const { engine, signal } = means;
  const lease = beside(means.lease, control, engine);
  const run: Run = { ...means, lease, lines: [], names: await lease.hold((query) => namesOnServer(query, engine)) };
  for (const one of missingFrom(known, await lease.hold((query) => formOfTables(query, known.own)))) {
    await lease.hold((query) => formReached(query, "begun", one.form));
    for (const task of one.expand.filter(({ isOfList }) => isOfList).map((step) => taskOf(run, step))) {
      signal?.throwIfAborted();
      if ("walk" in task) {
        await task.walk((work) => takeTurn(run, { name: task.name, isQuiet: true }, work), signal);
      } else {
        await takeTurn(run, task, task.run);
      }
    }
    await lease.hold((query) => formReached(query, "expanded", one.form));
  }
}

const missingFrom = ({ forms }: KnownForms, has: number) => forms.filter(({ form }) => form > has);

/** Asks for the lease beside the records before each use of the other database. */
const beside = (lease: Lease, control: Pool, engine: Engine): Lease => ({
  async hold(work) {
    await lease.hold((query) => query("SELECT 1 AS one", []));
    return onServer(control, engine, async (query, connection) => {
      let isLast = false;
      try {
        return await work(query, () => {
          isLast = true;
        });
      } finally {
        if (isLast) {
          connection.breakOff();
        }
      }
    });
  },
  giveBack: async () => {},
});

/** Of a table that is changed, a step needs only the name. */
const named = (name: string): Table => ({ name, collection: { owner: "core", id: name }, columns: [], keys: [] });

function taskOf(run: Run, step: FormStep): Task | LongTask {
  const { engine, give } = run;
  const [name, table] = [nameOf(step), named(step.table)];
  switch (step.kind) {
    case "table":
      return {
        name,
        async run(query) {
          if (!(await namesOnServer(query, engine)).has(step.table)) {
            await query(step.as[engine], []);
          }
          await give(query, [step.table], step.rights);
        },
      };
    case "column": {
      const standard = step.standard && ` DEFAULT ${step.standard[engine]}`;
      const text = sql.addWrittenColumn(engine, table, step.name, `${step.type[engine]}${standard ?? ""}`);
      return changeOf(run, { name, kind: "sql", sql: text, about: { does: "add-column", table, name: step.name } });
    }
    case "index": {
      const key = { name: step.name, kind: "ix", columns: step.on } as const;
      const about = { does: "add-index", table, key } as const;
      return changeOf(run, { name, kind: "sql", sql: sql.addIndex(engine, table, key), about });
    }
    case "fill":
      return { name, walk: (turn) => fillRows(turn, engine, step) };
    default:
      throw new Error(`${name} belongs to contracting.`);
  }
}

const atOnce = 1000;

/** Rows by their key, for each server in the form with which it finds the place in the key. With the other one, it reads the table. */
function compared(engine: Engine, by: readonly string[], sign: "<=" | ">", key: readonly unknown[], first: number) {
  const names = by.map((name) => quoted(engine, name));
  if (engine === "postgres") {
    return {
      text: `(${names.join(", ")}) ${sign} (${key.map((_, at) => `$${first + at}`).join(", ")})`,
      values: [...key],
    };
  }
  const isLast = (at: number) => at === names.length - 1;
  const parts = names.map((name, at) => {
    const before = names.slice(0, at).map((one) => `${one} = ?`);
    return `(${[...before, `${name} ${sign === "<=" && !isLast(at) ? "<" : sign} ?`].join(" AND ")})`;
  });
  return { text: `(${parts.join(" OR ")})`, values: names.flatMap((_, at) => key.slice(0, at + 1)) };
}
const all = { text: "1 = 1", values: [] };

/**
 * Goes on behind the last key, so a large table is read once. Only rows that are still empty are written: what a newer version has
 * written stays.
 */
async function fillRows(
  turn: Parameters<LongTask["walk"]>[0],
  engine: Engine,
  { table, column, value, by }: Extract<FormStep, { kind: "fill" }>,
): Promise<void> {
  const [on, field] = [quoted(engine, table), quoted(engine, column)];
  const names = by.map((name) => quoted(engine, name)).join(", ");
  let last: readonly unknown[] | undefined;
  do {
    const behind = last === undefined ? all : compared(engine, by, ">", last, 1);
    const ends = `SELECT ${names} FROM ${on} WHERE ${behind.text} ORDER BY ${names} LIMIT 1 OFFSET ${atOnce - 1}`;
    const { rows } = await turn((query: Query) => query(ends, behind.values));
    const [end] = rows.map((row) => by.map((name) => row[name]));
    const upTo = end === undefined ? all : compared(engine, by, "<=", end, behind.values.length + 1);
    const text = `UPDATE ${on} SET ${field} = ${value[engine]} WHERE ${behind.text} AND ${upTo.text} AND ${field} IS NULL`;
    await turn((query: Query) => query(text, [...behind.values, ...upTo.values]));
    last = end;
  } while (last !== undefined);
}
