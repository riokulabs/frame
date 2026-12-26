// Runs the migrations of an app, with what `data` does for them (RFC 19 rule 31). It runs no code of the app.
import { fillRecords } from "@unpublished/data";
import {
  contract,
  type Database,
  expand,
  openDatabase,
  type RunOptions,
  storedNames,
  type Table,
  tablesOf,
} from "@unpublished/database";
import type { Model } from "@unpublished/schema";

const closeMs = 5000;

type AppRun = Omit<RunOptions, "work">;

/** `expand` of `database`, which cannot fill records itself. Its account writes the records too. */
export const expandApp = (options: AppRun): ReturnType<typeof expand> => withFilling(expand, options);

/** `contract` of `database`, which fills what an older release has left empty since then. */
export const contractApp = (options: AppRun): ReturnType<typeof contract> => withFilling(contract, options);

async function withFilling(run: typeof expand, options: AppRun): ReturnType<typeof expand> {
  const { database: address, history } = options;
  const names = storedNames(history);
  const tables = new Map<Model, readonly Table[]>();
  const tablesFor = (model: Model) => {
    const made = tables.get(model) ?? tablesIn(address.engine, model, names);
    tables.set(model, made);
    return made;
  };
  // Most runs fill nothing, and need no more connections.
  let opened: Promise<Database> | undefined;
  const fill: NonNullable<RunOptions["work"]>["fill"] = async (task, model) => {
    opened ??= openDatabase({ ...address, max: 1 });
    await fillRecords({ database: await opened, model, tables: tablesFor(model) }, task);
  };
  try {
    return await run({ ...options, work: { fill } });
  } finally {
    // One that did not open has failed the run already.
    const database = await opened?.catch(() => undefined);
    await database?.close(AbortSignal.timeout(closeMs));
  }
}

function tablesIn(...of: Parameters<typeof tablesOf>): readonly Table[] {
  const made = tablesOf(...of);
  if (!made.ok) {
    throw new Error("The run has made these tables, so they cannot be refused here.");
  }
  return made.tables;
}
