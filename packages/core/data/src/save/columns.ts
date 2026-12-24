/// <reference lib="esnext.temporal" />
// Turns the values of a record into those of the columns of its table (RFC 17 rules 9 and 10, RFC 24 rule 32).
import type { Forms } from "@unpublished/contracts";
import { stored, systemNames, type Table } from "@unpublished/database";
import type { SystemField } from "@unpublished/schema";
import type { Filled } from "./content.ts";
import type { NewRecord } from "./rights.ts";

export function systemColumns({ columns }: Table, system: NewRecord["system"]) {
  return Object.fromEntries(
    (Object.keys(system) as SystemField[]).map((name) => {
      const own = systemNames[name];
      const form = columns.find((column) => column.name === own)?.form ?? "text";
      return [own, sent(form, system[name] ?? null)];
    }),
  );
}

/** Every column gets a value, because the default of a column is only a net for an older release (RFC 17 rule 9). */
export function columnsOf({ columns }: Table, filled: readonly Pick<Filled, "field" | "value">[]) {
  return Object.fromEntries(
    filled.flatMap(({ field, value }) => {
      const own = columns.filter((column) => column.field?.owner === field.owner && column.field.id === field.id);
      const parts = partsOf(field.type, value);
      return own.map(({ name, form }, index) => [name, sent(form, parts[index] ?? null)]);
    }),
  );
}

/** One for each column, in the order of `columnNames`. */
function partsOf(type: Filled["field"]["type"], value: unknown): readonly unknown[] {
  if (value === null) {
    return [];
  }
  switch (type) {
    case "money": {
      const { amount, currency } = value as { amount: string; currency: string };
      return [amount, currency];
    }
    case "period": {
      const { start, end } = value as { start: string; end: string | null };
      return [start, end];
    }
    case "zonedDatetime": {
      const { local, zone } = value as { local: string; zone: string };
      return [local, zone, momentIn(local, zone)];
    }
    default:
      return [value];
  }
}

/** Of a time that the clocks skip or have twice, the one that calendars take: later by the gap, or the first. */
const momentIn = (local: string, zone: string) =>
  new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(zone).epochMilliseconds).toISOString();

const cast: readonly (keyof Forms)[] = ["datetime", "localDatetime", "bigint", "decimal", "json"];
const sent = (form: keyof Forms, value: unknown) =>
  cast.includes(form) ? stored(form, value as Forms[typeof form] | null) : value;
