// Faults that are planted on purpose in the framework or the database. Each has to be found by the row that is meant for it.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changeFile, repository } from "../support/app.ts";
import type { RowName } from "./rows.ts";

export interface PlantedFault {
  readonly name: string;
  readonly row: RowName;
  /** The files of the framework that are changed, for the servers of this trial alone. */
  readonly changes?: readonly { readonly file: string; readonly from: string; readonly to: string }[];
  readonly losesLast?: true;
}

const transaction = "packages/core/database/dist/transaction/transaction.js";
const repeatKey = "packages/core/data/dist/save/request-key.js";
const inOneWorkspace = "return inWorkspace(engine, pool, kind, workspaceId, inSession, options);";

export const plantedFaults: readonly PlantedFault[] = [
  {
    name: "a server says that a change failed, and it was saved",
    row: "only what a fault allows goes wrong",
    changes: [
      { file: transaction, from: "? error : outcomeUnknown(error);", to: "? error : unavailable(error.cause);" },
    ],
  },
  {
    name: "the database answers before the change has left its own memory",
    row: "each new record is there once",
    losesLast: true,
  },
  {
    name: "a server repeats by itself what may have been saved",
    row: "each new record is there once",
    changes: [
      {
        file: transaction,
        from: inOneWorkspace,
        to: `const again = (globalThis.trialAgain ??= new AsyncLocalStorage());
        return inWorkspace(engine, pool, kind, workspaceId, inSession, options).catch(async (error) => {
            if (error?.code !== "database.outcome_unknown") throw error;
            await new Promise((goOn) => setTimeout(goOn, 200));
            return again.run(true, () => inWorkspace(engine, pool, kind, workspaceId, inSession, options));
        });`,
      },
      {
        file: repeatKey,
        from: "const { build, rows, run, workspaceId } = session;",
        to: 'if (globalThis.trialAgain?.getStore()) return "new";\n    const { build, rows, run, workspaceId } = session;',
      },
    ],
  },
  {
    name: "a server does not know what became of a change that it had not begun to save",
    row: "only what a fault allows goes wrong",
    changes: [
      {
        file: transaction,
        from: "? unavailable(cause) : error;\n        }\n        finally",
        to: `? unavailable(cause)
                : kind === "transaction" && error?.code === "database.unavailable" ? outcomeUnknown(error) : error;
        }
        finally`,
      },
    ],
  },
];

/** Writes the changed files into the folder of the trial. Gives the volumes that put them in the place of the real ones. */
export function volumesOf({ changes = [] }: PlantedFault, folder: string): readonly string[] {
  return [...new Set(changes.map(({ file }) => file))].map((file, index) => {
    const [original, changed] = [join(repository, file), join(folder, `planted-${index}.js`)];
    writeFileSync(changed, readFileSync(original, "utf8"));
    for (const { from, to } of changes.filter((one) => one.file === file)) {
      changeFile(changed, from, to);
    }
    return `${changed}:${original}:ro`;
  });
}
