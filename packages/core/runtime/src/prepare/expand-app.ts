// Runs the migrations of an app, with what `data` does for them (RFC 19 rule 31). It runs no code of the app.
import { fillRecords, givenOutTwice, readForCode, saveWorkedOut, takeAnew } from "@unpublished/data";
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
export const expandApp = (options: AppRun): ReturnType<typeof expand> => withRecords(expand, options);

/** `contract` of `database`, which fills what an older release has left empty since then. */
export const contractApp = (options: AppRun): ReturnType<typeof contract> => withRecords(contract, options);

async function withRecords(run: typeof expand, options: AppRun): ReturnType<typeof expand> {
  const { database: address, history } = options;
  const names = storedNames(history);
  const tables = new Map<Model, readonly Table[]>();
  const tablesFor = (model: Model) => {
    const made = tables.get(model) ?? tablesIn(address.engine, model, names);
    tables.set(model, made);
    return made;
  };
  // Most runs fill nothing, and need no more connections. Code works for several workspaces at once.
  let opened: Promise<Database> | undefined;
  const place = async (model: Model, now = tablesFor(model)) => {
    opened ??= openDatabase({ ...address, max: 4 });
    return { database: await opened, model, tables: now };
  };
  const placeOfCode = async ({ before, model }: { readonly before: Model; readonly model: Model }) => ({
    ...(await place(model)),
    before: tablesFor(before),
  });
  const work: NonNullable<RunOptions["work"]> = {
    fill: async (task, model) => fillRecords(await place(model), task),
    takeAnew: async (task, model) => takeAnew(await place(model), task),
    readForCode: async (task, ids) => readForCode(await placeOfCode(task), task, ids),
    saveWorkedOut: async (task, records) => saveWorkedOut(await placeOfCode(task), task, records),
    givenOutTwice: async ({ tables: now, ...task }, model) => givenOutTwice(await place(model, now), task),
  };
  try {
    return await run({ ...options, work });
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
