// Reads the entries of one record (RFC 25 rules 29 and 51 to 54, RFC 63 part 1).
import { type Session, stored } from "@unpublished/database";
import type { StoredEntry, StoredValues, Visible } from "./shown-entry.ts";

const day = 24 * 60 * 60 * 1000;
/** What is shown ends on the day, also while the database still has it. No setting says another number yet. */
const [entriesMs, valuesMs] = [400 * day, 90 * day];
/** One call looks at no more, however many of them are hidden. */
const mostLooked = 1000;

export interface Asked {
  /** By owner and ID. A record and a member could once get the same ID. */
  readonly collection: string;
  readonly id: string;
  readonly now: string;
  /** A version. */
  readonly before?: number | undefined;
  readonly limit: number;
}

const ago = ({ now }: Asked, ms: number) => stored("datetime", new Date(Date.parse(now) - ms).toISOString());

/** The page, and where the next one begins. `see` gives nothing for an entry that the reader does not get. */
export async function lookThrough(
  session: Session,
  asked: Asked,
  see: (entry: StoredEntry) => Visible | undefined,
): Promise<{ readonly page: readonly Visible[]; readonly next?: number }> {
  const page: Visible[] = [];
  let [looked, last] = [0, 0];
  for await (const entry of entriesFrom(session, asked)) {
    if (looked === mostLooked) {
      return { page, next: last };
    }
    const visible = see(entry);
    if (visible !== undefined && page.length === asked.limit) {
      return { page, next: page.at(-1)?.entry.version ?? last };
    }
    page.push(...(visible === undefined ? [] : [visible]));
    looked += 1;
    last = entry.version;
  }
  return { page };
}

/** One more than a call looks at. Nearly always the first statement is enough. */
async function* entriesFrom(session: Session, asked: Asked) {
  const first = await entriesOf(session, asked, asked.limit + 1);
  yield* first;
  const last = first[asked.limit];
  if (last !== undefined) {
    yield* await entriesOf(session, { ...asked, before: last.version }, mostLooked - asked.limit);
  }
}

async function entriesOf({ build, rows, workspaceId }: Session, asked: Asked, most: number): Promise<StoredEntry[]> {
  const query = build
    .selectFrom("sys_change as e")
    .innerJoin("sys_commit as c", (join) =>
      join.onRef("c.workspace_id", "=", "e.workspace_id").onRef("c.id", "=", "e.commit").onRef("c.at", "=", "e.at"),
    )
    .select(["e.at", "e.version", "e.kind", "e.fields", "e.part", "c.cause", "c.parts", "c.form"])
    .where("e.workspace_id", "=", workspaceId)
    .where("e.record", "=", asked.id)
    .where("e.collection", "=", asked.collection)
    .where("e.at", ">=", ago(asked, entriesMs))
    // Otherwise the server looks into each of the months ahead too. The day is for a server whose clock is not ours.
    .where("e.at", "<", ago(asked, -day))
    .$if(asked.before !== undefined, (all) => all.where("e.version", "<", asked.before))
    .orderBy("e.version", "desc")
    .limit(most);
  const found = await rows(query, {
    ...{ at: "datetime", version: "integer", kind: "text", fields: "json", part: "integer" },
    ...{ cause: "text", parts: "json", form: "integer" },
  } as const);
  return found.map(({ at, version, kind, fields, part, cause, parts, form }) => ({
    ...{ at: String(at), version: Number(version), kind: kind as StoredEntry["kind"], part: Number(part) },
    ...{ keys: Object.keys(Object(fields)), cause: cause as StoredEntry["cause"], form: Number(form) },
    parts: parts as unknown as StoredEntry["parts"],
  }));
}

/** By the version of each entry. One whose values are too old, or gone, is missing. */
export async function keptValues(
  { build, rows, workspaceId }: Session,
  asked: Asked,
  page: readonly Visible[],
): Promise<ReadonlyMap<number, StoredValues>> {
  const times = new Map(page.flatMap(({ entry, keys }) => (keys.length > 0 ? [[entry.version, entry.at]] : [])));
  if (times.size === 0) {
    return new Map();
  }
  const query = build
    .selectFrom("sys_change_values")
    .select(["version", "at", "values"])
    .where("workspace_id", "=", workspaceId)
    .where("record", "=", asked.id)
    .where("version", "in", [...times.keys()])
    .where("at", ">=", ago(asked, valuesMs))
    .where("at", "<", ago(asked, -day));
  const found = await rows(query, { version: "integer", at: "datetime", values: "json" });
  // They stand there without their collection. Those of one entry have its time.
  const own = found.filter(({ version, at }) => times.get(Number(version)) === String(at));
  return new Map(own.map(({ version, values }) => [Number(version), values as unknown as StoredValues]));
}
