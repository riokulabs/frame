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
const runAction = "packages/core/actions/dist/run/run-action.js";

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
    // With the same IDs or the same key, the database would refuse the second time.
    changes: [
      {
        file: transaction,
        from: "function outcomeUnknown(error) {",
        to: `function outcomeUnknown(error) {
    const heard = globalThis.trialHeard?.getStore();
    if (heard) heard.isUnknown = true;`,
      },
      {
        file: runAction,
        from: 'import { randomUUIDv7 } from "node:crypto";',
        to: 'import { AsyncLocalStorage } from "node:async_hooks";\nimport { randomUUIDv7 } from "node:crypto";',
      },
      {
        file: runAction,
        from: "export async function runAction(world, given, { ofRoute, before } = {}) {",
        to: `export async function runAction(world, given, rest = {}) {
    const heard = { isUnknown: false };
    globalThis.trialHeard ??= new AsyncLocalStorage();
    const answer = await globalThis.trialHeard.run(heard, () => runActionOnce(world, given, rest));
    const { ofRoute } = rest;
    return heard.isUnknown ? runActionOnce(world, { ...given, key: undefined }, { ...(ofRoute && { ofRoute }) }) : answer;
}
async function runActionOnce(world, given, { ofRoute, before } = {}) {`,
      },
    ],
  },
  {
    name: "a server does not know what became of a change that it had not begun to save",
    row: "only what a fault allows goes wrong",
    changes: [
      {
        file: transaction,
        from: "? takesNoChanges(cause) : error;\n        }\n        finally",
        to: `? takesNoChanges(cause)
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
