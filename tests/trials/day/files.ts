// The files of a day: what the trial wrote while it ran, and what stood in the database at its end.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entriesOf, ListFile } from "../support/list-file.ts";
import { listFiles, type StoredState } from "../support/lists.ts";
import type { DayLists } from "./count.ts";
import type { StoredEntry } from "./records.ts";

/** Those of a day. What is stored stands there one record to a line, because all of it does not fit into one text. */
export const dayFiles = {
  ...listFiles,
  faults: "faults.jsonl",
  records: "records.jsonl",
  history: "history.jsonl",
  rest: "rest.json",
} as const;

export function readDay(folder: string): DayLists {
  const rest: Pick<DayLists, "jobs" | "countedByApp"> = JSON.parse(readFileSync(join(folder, dayFiles.rest), "utf8"));
  return {
    requests: entriesOf(folder, dayFiles.requests),
    letters: entriesOf(folder, dayFiles.letters),
    servers: entriesOf(folder, dayFiles.servers),
    faults: existsSync(join(folder, dayFiles.faults)) ? entriesOf(folder, dayFiles.faults) : [],
    records: entriesOf(folder, dayFiles.records),
    history: entriesOf(folder, dayFiles.history),
    jobs: rest.jobs,
    countedByApp: rest.countedByApp,
  };
}

/** Writes what is stored in the order in which the count wants it. */
export function writeStored(folder: string, stored: StoredState): void {
  const records = new ListFile<StoredEntry>(folder, dayFiles.records);
  for (const [type, all] of [
    ["customer", stored.customers],
    ["project", stored.projects],
    ["invoice", stored.invoices],
  ] as const) {
    for (const one of all) {
      records.add({ type, ...one });
    }
  }
  records.close();
  const history = new ListFile<StoredState["history"][number]>(folder, dayFiles.history);
  const inOrder = stored.history.toSorted((a, b) =>
    a.record === b.record ? a.version - b.version : a.record < b.record ? -1 : 1,
  );
  for (const one of inOrder) {
    history.add(one);
  }
  history.close();
  const { jobs, countedByApp } = stored;
  writeFileSync(join(folder, dayFiles.rest), JSON.stringify({ jobs, countedByApp }));
}
