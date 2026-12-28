// Changes many rows in one statement, each in its own way.
import type { Session } from "@unpublished/database";
import { inGroups } from "../statement-size.ts";

export interface RowUpdate {
  readonly id: string;
  /** By the names of the columns. */
  readonly values: Readonly<Record<string, unknown>>;
  readonly raisesVersion?: boolean;
}

/** The server looks for each row in the list of all, so more of them would not be quicker. */
const mostRows = 100;

/** A statement for each row would take a message each, and a table can have millions. Gives how many rows were there. */
export async function updateEach(
  { build, run, workspaceId }: Session,
  table: string,
  rows: readonly RowUpdate[],
): Promise<number> {
  let count = 0;
  const kindOf = ({ values, raisesVersion = false }: RowUpdate) => `${raisesVersion} ${Object.keys(values).join()}`;
  for (const alike of Map.groupBy(rows, kindOf).values()) {
    for (const group of inGroups(alike, ({ values }) => values, mostRows)) {
      const [first] = group;
      const names = Object.keys(first?.values ?? {});
      const change = build.updateTable(table).set(({ eb }) => ({
        ...Object.fromEntries(
          names.map((name) => {
            const [begin, ...others] = group.map(({ id, values }) => ({ id, value: values[name] }));
            // With `val`, each goes to the server apart. A number by itself would stand in the text of the statement.
            const begun = eb.case().when("id", "=", begin?.id).then(eb.val(begin?.value));
            const cases = others.reduce((all, { id, value }) => all.when("id", "=", id).then(eb.val(value)), begun);
            // It is never reached, and says of which type the values are.
            return [name, cases.else(eb.ref(name)).end()];
          }),
        ),
        ...(first?.raisesVersion === true && { version: eb("version", "+", 1) }),
      }));
      const ids = group.map(({ id }) => id);
      count += await run(change.where("workspace_id", "=", workspaceId).where("id", "in", ids));
    }
  }
  return count;
}
