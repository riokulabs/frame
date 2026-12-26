// The rows of what is given out: how they are read and written.
import type { Ref } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { inGroups } from "../statement-size.ts";
import type { Taken } from "./taken-by.ts";

/** By record, with the owner of each entry in front of its ID. */
export async function takenBefore(
  session: Session,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly Taken[]>> {
  if (ids.length === 0) {
    return new Map();
  }
  const { build, rows, workspaceId } = session;
  const query = build
    .selectFrom("sys_taken")
    .select(["record", "entry", ...columns])
    .where("workspace_id", "=", workspaceId);
  const found = await rows(query.where("record", "in", ids), {
    ...{ record: "id", entry: "text", ...shape },
  });
  const all = found.map((row) => ({
    record: String(row.record),
    taken: { entry: String(row.entry), ...partOf(row) },
  }));
  return new Map([...Map.groupBy(all, ({ record }) => record)].map(([id, own]) => [id, own.map(({ taken }) => taken)]));
}

/** The columns of what is taken, and how each is read. */
export const columns = ["thing", "counts_with", "value", "amount", "starts_at", "ends_at"] as const;
export const shape = {
  thing: "id",
  counts_with: "text",
  value: "text",
  amount: "integer",
  starts_at: "datetime",
  ends_at: "datetime",
} as const;

export function partOf(row: Readonly<Record<keyof typeof shape, unknown>>): Omit<Taken, "entry"> {
  const { starts_at: from, ends_at: to } = row;
  return {
    ...{ thing: String(row.thing), countsWith: String(row.counts_with), amount: Number(row.amount) },
    ...(row.value !== null && { value: String(row.value) }),
    ...(from !== null && { startsAt: String(from) }),
    ...(to !== null && { endsAt: String(to) }),
  };
}

export async function writeTaken(
  session: Session,
  records: readonly { readonly id: string; readonly collection: Ref; readonly now: readonly Taken[] }[],
): Promise<void> {
  const moment = (value: string | undefined) => (value === undefined ? null : stored("datetime", value));
  const rows = records.flatMap(({ id: record, collection: { owner }, now }) =>
    now.map((one) => ({ record, ...one, entry: `${owner}.${one.entry}` })),
  );
  for (const group of inGroups(rows, (row) => row)) {
    const values = group.map(({ record, entry, thing, countsWith, value = null, amount, startsAt, endsAt }) => ({
      ...{ workspace_id: session.workspaceId, record, entry, thing, counts_with: countsWith, value, amount },
      ...{ starts_at: moment(startsAt), ends_at: moment(endsAt) },
    }));
    await session.run(session.build.insertInto("sys_taken").values(values));
  }
}
