// Faults that are planted on purpose. The trial has to end in "failed" with each of them, by the row that is meant for it.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RowName } from "../day/rows.ts";
import { type Change, changeFile, repository } from "../support/app.ts";

export interface Fault {
  readonly name: string;
  readonly row: RowName;
  /** In the copy of the app. */
  readonly change?: Change;
  /** In the code of the framework, for the servers of this trial alone. */
  readonly answersEarly?: true;
  readonly forgetsKeys?: true;
  readonly losesCustomer?: true;
}

export const faults: readonly Fault[] = [
  { name: "a server answers before it has saved", row: "each new record is there once", answersEarly: true },
  { name: "a request is repeated with another key", row: "each new record is there once", forgetsKeys: true },
  {
    ...{ name: "a job has another key each time", row: "a letter for each payment, and no other" },
    change: { file: "jobs/receipt.ts", from: "key: job.id", to: "key: crypto.randomUUID()" },
  },
  { name: "a confirmed record is gone", row: "each new record is there once", losesCustomer: true },
];

const saving = "packages/core/database/dist/transaction/transaction.js";

/** Gives the volume that puts the changed file in the place of the real one. The answer goes out 200 ms before the change is saved. */
export function answeringEarly(folder: string): readonly string[] {
  const [original, changed] = [join(repository, saving), join(folder, "transaction.js")];
  writeFileSync(changed, readFileSync(original, "utf8"));
  changeFile(
    changed,
    "return inWorkspace(engine, pool, kind, workspaceId, inSession, options);",
    `if (kind === "read") return inWorkspace(engine, pool, kind, workspaceId, inSession, options);
        return new Promise((resolve, reject) => {
            const early = async (query, work) => {
                const value = await inSession(query, work);
                resolve(value);
                await new Promise((goOn) => setTimeout(goOn, 200));
                return value;
            };
            inWorkspace(engine, pool, kind, workspaceId, early, options).then(resolve, reject);
        });`,
  );
  return [`${changed}:${original}:ro`];
}
