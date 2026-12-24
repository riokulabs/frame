// The first run: an empty database gets all tables of the last migration at once (RFC 19 rules 29 and 61).
import type { Engine } from "../connect/connect.ts";
import { type Migration, storedNames } from "../plan/plan.ts";
import { addForeignKey, type Table } from "../tables/tables.ts";
import {
  carryOut,
  type Finished,
  lineOf,
  makeTable,
  type Run,
  refuseMade,
  startedIn,
  type Task,
  writeAs,
} from "./carry-out.ts";
import { hasKey } from "./journal.ts";
import { RunStopped } from "./lease.ts";
import { storedTables } from "./stored-tables.ts";

/** The first run (rule 29): all tables of the last of these migrations. */
export async function createAll(run: Run, past: Finished): Promise<void> {
  const last = past.at(-1);
  if (last === undefined) {
    return;
  }
  const { engine, lines, names } = run;
  const steps = firstSteps(run, inOrder(tablesFor(engine, last.migration, past)));
  const started = startedIn(lines, last.migration, "expand");
  refuseMade(
    steps.flatMap(({ makes, name }) =>
      makes !== undefined && names.has(makes) && !started.has(name) ? [`table ${makes}`] : [],
    ),
  );
  await writeAs(run, [lineOf(last, "expand", "begin")]);
  await carryOut(run, last, "expand", steps);
  // The whole history counts as done. All in one statement: until then, the next run is still the first one.
  await writeAs(
    run,
    past.flatMap((one) =>
      (["expand", "contract"] as const).flatMap((part) => ["begin", "end"].map((step) => lineOf(one, part, step))),
    ),
  );
}

/** Before all others, so a run that was killed leaves no records' table without them (RFC 35, "Tables and types"). */
const ofWorkspaces: readonly string[] = ["sys_directory", "sys_workspace"];
const inOrder = (tables: readonly Table[]): readonly Table[] => [
  ...tables.filter(({ name }) => ofWorkspaces.includes(name)),
  ...tables.filter(({ name }) => !ofWorkspaces.includes(name)),
];

/** Those of the last model, and what its disabled plugins have there. */
export function tablesFor(engine: Engine, migration: Migration, past: Finished): readonly Table[] {
  const made = storedTables(engine, migration, migration.model, storedNames({ finished: past }));
  if (!made.ok) {
    // Planning refuses these too, so only a file from another version of the framework comes here.
    const [first] = made.problems;
    throw new RunStopped({
      ...{ code: "migration.invalid_file", where: first?.where ?? [], fix: first?.fix ?? "Plan again." },
      message: first?.message ?? "This model has no tables.",
    });
  }
  return made.tables;
}

interface FirstStep extends Task {
  readonly makes?: string;
}

function firstSteps(run: Run, tables: readonly Table[]): readonly FirstStep[] {
  const { engine } = run;
  return [
    ...tables.map((table): FirstStep => {
      const { name } = table;
      return {
        ...{ name: `create-table ${name}`, makes: name },
        run: (query) => makeTable(query, run, table),
      };
    }),
    // After all tables, so that two collections can point to each other.
    ...tables.flatMap((table) =>
      table.keys
        .filter(({ kind }) => kind === "fk")
        .map(
          (key): FirstStep => ({
            name: `add-foreign-key ${key.name}`,
            async run(query) {
              if (!(await hasKey(query, engine, "fk", table.name, key.name))) {
                await query(addForeignKey(engine, table, key), []);
              }
            },
          }),
        ),
    ),
  ];
}
