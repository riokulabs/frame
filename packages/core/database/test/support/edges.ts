// The type of each form on both databases, and values at the edges of each form.
import type { Engine, Forms } from "../../src/connect/connect.ts";
import { stored } from "../../src/transaction/values.ts";

export type Form = keyof Forms;

/** The types of RFC 17 rule 6. */
export const types: Record<Form, Record<Engine, string>> = {
  id: { postgres: "uuid", mariadb: "uuid" },
  text: { postgres: 'text COLLATE "C"', mariadb: "mediumtext COLLATE utf8mb4_nopad_bin" },
  integer: { postgres: "bigint", mariadb: "bigint" },
  bigint: { postgres: "bigint", mariadb: "bigint" },
  decimal: { postgres: "numeric(38,2)", mariadb: "decimal(38,2)" },
  float: { postgres: "double precision", mariadb: "double" },
  boolean: { postgres: "boolean", mariadb: "boolean" },
  date: { postgres: "date", mariadb: "date" },
  time: { postgres: "time(0)", mariadb: "time(0)" },
  datetime: { postgres: "timestamptz(3)", mariadb: "datetime(3)" },
  localDatetime: { postgres: "timestamp(3)", mariadb: "datetime(3)" },
  json: { postgres: "jsonb", mariadb: "json" },
};
export const forms = Object.keys(types) as Form[];
const throughStored: readonly Form[] = ["bigint", "decimal", "datetime", "localDatetime", "json"];

/** The edges of each form. */
export const same: { readonly [F in Form]: readonly Forms[F][] } = {
  id: ["019b0000-0000-7000-8000-000000000001", "ffffffff-ffff-7fff-bfff-ffffffffffff"],
  text: ["", "a", "a  ", "A", "\u00e9", "e\u0301", "\u{1f600}", "null", "{}", 'it\'s \\ "b"\n'],
  integer: [0, -1, 2147483648, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER],
  // Two that are the same as a `double` stand beside each other, here and in `decimal`.
  bigint: ["0", "9223372036854775807", "9223372036854775806", "-9223372036854775808", "9007199254740993"],
  decimal: ["12.50", "0.00", "-0.01", `${"9".repeat(36)}.99`, `${"9".repeat(36)}.98`],
  float: [0, 0.1, 1e308, -1e308, 5e-324, 123456789.12345679, 3000000000],
  boolean: [true, false],
  date: ["0001-01-01", "2026-12-22", "9999-12-31"],
  time: ["00:00:00", "23:59:59"],
  datetime: ["1000-01-01T00:00:00.000Z", "2026-12-22T10:00:00.500Z", "9999-12-31T23:59:59.999Z"],
  // No clock in Berlin shows the first one.
  localDatetime: ["2026-03-29T02:30:00", "9999-12-31T23:59:59"],
  json: [
    { b: 1, a: [null, true, "\u00e9\\\u{1f600}"] },
    ...[[], "a text", "null", false, 0, 1e300, 5e-324, 123456789012345680000],
    JSON.parse('{"__proto__":{"a":1}}'),
    // It looks like a part of a statement.
    { kind: "TableNode" },
  ],
};

/** The value as it goes into a statement. */
export const storedAs = (form: Form, value: unknown) =>
  throughStored.includes(form) ? stored(form, value as never) : value;
