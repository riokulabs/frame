// What happened to each record in a whole change, for the code that starts jobs after it. It never has a value.
import { type Collection, type Model, nameIn } from "@unpublished/schema";
import type { RecordChange, WrittenEvent } from "../history/history.ts";
import type { ChangePart } from "./save.ts";

/** One event of the app's own code, or one of the four that every collection has. */
export interface Happened {
  /** Such as "invoice.paid" or "invoice.updated". */
  readonly name: string;
  readonly record: string;
  /** The one that the record has at the end. */
  readonly version: number;
  /** The names of the fields that changed, sorted. Empty for an event that code or a transition names. */
  readonly changed: readonly string[];
  /** Whether this change changed the record. An event of code can be about another one. */
  readonly isOfChange: boolean;
  /** The action whose code named the event. */
  readonly by?: string;
}

/** An update that left every value as it was is in no history. */
const isKept = ({ kind, fields }: RecordChange) => kind !== "update" || fields.length > 0;

/** First the events that somebody named, in their order, and then what became of each record, by its ID. */
export function happenedIn(
  { collections }: Pick<Model, "collections">,
  runs: readonly RecordChange[],
  named: readonly WrittenEvent[],
  parts: readonly Pick<ChangePart, "name">[],
): readonly Happened[] {
  const byRecord = Map.groupBy(runs.filter(isKept), ({ id }) => id);
  const became = [...byRecord].flatMap(([record, own]): Happened[] => {
    const [first] = own;
    const last = own.at(-1);
    const collection = collections.find(
      (one) => one.owner === first?.collection.owner && one.id === first.collection.id,
    );
    const word = first && last && wordFor(first, last);
    if (collection === undefined || collection.scope !== "workspace" || word === undefined) {
      return [];
    }
    const about = { record, version: last?.version ?? 0, changed: changedIn(collection, own), isOfChange: true };
    return [{ name: `${collection.name}.${word}`, ...about }];
  });
  return [
    ...named.map(({ event, record, version, part }) => {
      const { name: by } = parts[part] ?? {};
      return { name: event, record, version, changed: [], isOfChange: byRecord.has(record), ...(by && { by }) };
    }),
    ...became.sort((one, other) => (one.record < other.record ? -1 : 1)),
  ];
}

/** By how the record was before the change, and how it is after it. */
function wordFor(first: RecordChange, last: RecordChange): "created" | "updated" | "deleted" | "restored" | undefined {
  const wasThere = first.kind === "update" || first.kind === "delete";
  const isThere = last.kind !== "delete";
  if (wasThere) {
    return isThere ? "updated" : "deleted";
  }
  if (!isThere) {
    return undefined;
  }
  return first.kind === "restore" ? "restored" : "created";
}

/** As the history names them: it has none for a deletion. */
function changedIn(collection: Collection, own: readonly RecordChange[]): readonly string[] {
  const refs = own.filter(({ kind }) => kind !== "delete").flatMap(({ fields }) => fields.map(({ field }) => field));
  const fields = collection.fields.filter(({ owner, id }) => refs.some((ref) => ref.owner === owner && ref.id === id));
  return fields.map((field) => nameIn(collection, field)).sort();
}
