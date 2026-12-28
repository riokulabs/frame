// How code gets several related records: as a list if it asked for all of them.
import type { FoundRecord, Page } from "@unpublished/contracts";
import type { ReadQuestion } from "./read-question.ts";

/** In place of each `{ records, more }` without a limit, the records alone. With a limit, it says whether there are more. */
export function withLists({ include }: Pick<ReadQuestion, "include">, record: FoundRecord): FoundRecord {
  const changed: Record<string, FoundRecord[string]> = {};
  for (const { name, question } of include) {
    const value = record[name];
    if (typeof value !== "object" || value === null) {
      continue;
    }
    if ("records" in value) {
      const page = value as Pick<Page, "records" | "more">;
      const records = page.records.map((one) => withLists(question, one));
      changed[name] = question.limit === undefined ? records : { ...page, records };
    } else if ("id" in value) {
      changed[name] = withLists(question, value as FoundRecord);
    }
  }
  return { ...record, ...changed };
}
