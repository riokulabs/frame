// The form of each value, the same on both databases (RFC 16 rules 38 to 41, 58 and 59).
import type { Form, Json } from "@unpublished/contracts";
import { checkValue, type ValueShape } from "@unpublished/schema";
import { CastNode, type Expression, type OperationNode, RawNode, ValueNode } from "kysely";
import type { Engine, Forms } from "../connect/connect.ts";
import { DatabaseError } from "./errors.ts";

/** Stands as a value in a statement until its engine is known. Nothing outside can make one that looks like it. */
class Stored {
  readonly #sent: Readonly<Record<Engine, OperationNode>>;

  constructor(sent: Readonly<Record<Engine, OperationNode>>) {
    this.#sent = sent;
  }

  static read(value: unknown, engine: Engine): OperationNode | undefined {
    return typeof value === "object" && value !== null && #sent in value ? value.#sent[engine] : undefined;
  }
}

/** Both databases have at most 38 digits in a `decimal`. */
const digits = 38;
/** How many lists and objects may lie inside each other. MariaDB refuses more, and PostgreSQL would save them. */
const maximumDepth = 31;

/** A value in the form that a server reads without a loss (rule 40). It throws a `TypeError` for any other. */
export function stored<F extends keyof Forms>(form: F, value: Forms[F] | null): Expression<unknown> {
  return expressionOf(new Stored(value === null ? same(null) : sentAs(form, value)));
}

/** The same for a part that is made for one engine. */
export const asStored = (sent: OperationNode): Expression<unknown> =>
  expressionOf(new Stored({ postgres: sent, mariadb: sent }));

function expressionOf(value: Stored): Expression<unknown> {
  const node = ValueNode.create(value);
  return { expressionType: undefined, toOperationNode: () => node };
}

/** The part of a statement for this engine. What `stored` did not make comes back as it is. */
export const sqlOf = (engine: Engine, node: ValueNode): OperationNode => Stored.read(node.value, engine) ?? node;

/** What `stored` made of a value for this engine: the value for the driver, and the type that stands around it. */
export function storedFor(engine: Engine, value: unknown): { value: unknown; type?: OperationNode } | undefined {
  const node = Stored.read(value, engine);
  if (node === undefined) {
    return undefined;
  }
  const { expression, dataType } = CastNode.is(node) ? node : { expression: node, dataType: undefined };
  return { value: (expression as ValueNode).value, ...(dataType && { type: dataType }) };
}

const same = (value: string | null) => ({ postgres: ValueNode.create(value), mariadb: ValueNode.create(value) });
/** Without the cast, MariaDB compares the text with a column of numbers as a `double` (RFC 21 rule 29). */
const cast = (value: string, type: string) => ({
  postgres: ValueNode.create(value),
  mariadb: CastNode.create(ValueNode.create(value), RawNode.createWithSql(type)),
});

function sentAs(form: Form, value: unknown): Readonly<Record<Engine, OperationNode>> {
  switch (form) {
    case "datetime": {
      const moment = new Date(checked(form, { type: "datetime" }, value)).toISOString();
      // MariaDB takes no "Z". Its sessions have the time zone UTC (rule 42).
      const local = moment.replace("T", " ").replace("Z", "");
      return { postgres: ValueNode.create(moment), mariadb: ValueNode.create(local) };
    }
    case "localDatetime": {
      // It has the form of a moment without the "Z".
      checked(form, { type: "datetime" }, `${typeof value === "string" ? value : ""}Z`);
      const local = String(value);
      return local.length === 19 ? same(local.replace("T", " ")) : refuse(form);
    }
    case "bigint":
      return cast(checked(form, { type: "bigint" }, value), "signed");
    case "decimal": {
      const [, after = ""] = typeof value === "string" ? value.split(".") : [];
      const scale = after.length;
      const text = checked(form, { type: "decimal", precision: digits, scale }, value);
      return cast(text, `decimal(${digits}, ${scale})`);
    }
    case "json":
      return isKept(value, 0) ? same(JSON.stringify(value)) : refuse(form);
    default:
      throw new TypeError(`A value of the form ${form} stands in a statement as it is, without "stored".`);
  }
}

function checked(form: Form, shape: ValueShape, value: unknown): string {
  return typeof value === "string" && checkValue(shape, value).ok ? value : refuse(form);
}

function refuse(form: Form): never {
  throw new TypeError(`This value is no ${form} that both databases keep as it is.`);
}

/** PostgreSQL cannot save U+0000, and MariaDB would (rule 58). Half of a surrogate pair becomes another character. */
const isKeptText = (value: string) => !value.includes("\0") && value.isWellFormed();

function isKept(value: unknown, depth: number): value is Json {
  if (typeof value === "string") {
    return isKeptText(value);
  }
  if (typeof value !== "object" || value === null) {
    return value === null || typeof value === "boolean" || Number.isFinite(value);
  }
  if (depth === maximumDepth) {
    return false;
  }
  if (Array.isArray(value)) {
    // Array.from, because "every" leaves out what is missing in a list.
    return Array.from(value).every((one) => isKept(one, depth + 1));
  }
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.entries(value).every(([name, one]) => isKeptText(name) && isKept(one, depth + 1))
  );
}

/** The value that goes to the driver. It throws a `TypeError` for one that a server would change or refuse. */
export function asParameter(value: unknown): string | number | boolean | null {
  if (typeof value === "string" && isKeptText(value)) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value === 0 ? 0 : value; // Also for -0 (rule 41).
  }
  if (typeof value === "boolean" || value === null) {
    return value;
  }
  throw new TypeError(
    'A value in a statement is a text without U+0000, a finite number, true, false or null. Any other goes through "stored".',
  );
}

const date = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const time = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
/** PostgreSQL leaves zeros at the end out, and says which time zone it is. */
const moment = /^(.{10}) (.{8})(?:\.(\d{1,3}))?(?:\+00)?$/;

/** Turns what a driver gave into the form of the column. What has another one gives an error, and is never guessed. */
export function readerOf<F extends keyof Forms>(form: F): (value: unknown) => Forms[F] | null {
  const read = readers[form];
  return (value) => {
    if (value === null) {
      return null;
    }
    const found = read(value);
    if (found === undefined) {
      throw new DatabaseError(
        "database.failed",
        `The database gave a value that is no ${form}. Look whether something else than the framework changed this table.`,
      );
    }
    return found;
  };
}
export const fromDriver = <F extends keyof Forms>(form: F, value: unknown): Forms[F] | null => readerOf(form)(value);

/** What a driver knows of a column that no model names (rule 71). MariaDB has one type for both kinds of moments. */
export type ColumnType = Exclude<Form, "integer" | "datetime" | "localDatetime"> | "moment";

/** The value of such a column, as it stands in `others`. */
export function toOther(type: ColumnType, value: unknown): Json {
  return type === "moment" ? String(fromDriver("datetime", value)).replace("Z", "") : fromDriver(type, value);
}

/** Turns a value of `others` into the form that the column has in a model which knows it (rule 72). */
export function fromOther<F extends keyof Forms>(form: F, value: Json): Forms[F] {
  // JSON is the only form in which null is a value. In every other one, a null has no reader.
  return fromDriver(form, asDriven(form, value)) as Forms[F];
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** As a driver would give it, or undefined for what never stands in `others` for a column of this form. */
function asDriven(form: Form, value: Json): unknown {
  switch (form) {
    case "json":
      return JSON.stringify(value);
    case "float":
      return value; // Its reader takes nothing but a number.
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "id":
      return textLike(uuid)(value);
    case "datetime":
    case "localDatetime":
      return textLike(/^.{10}T.{8}\.\d{3}$/)(value)?.replace("T", " ");
    default:
      return anyText(value);
  }
}

const textLike = (pattern: RegExp) => (value: unknown) =>
  typeof value === "string" && pattern.test(value) ? value : undefined;
const anyText = textLike(/^/);
/** The driver of MariaDB gives a whole number as a `bigint`, and that of PostgreSQL as a text. */
const digitsAlone = textLike(/^-?\d+$/);
const wholeText = (value: unknown) => digitsAlone(typeof value === "bigint" ? String(value) : value);

const readers: { readonly [F in Form]: (value: unknown) => Forms[F] | undefined } = {
  id: anyText,
  text: anyText,
  integer(value) {
    const number = typeof value === "number" ? value : Number(wholeText(value) ?? Number.NaN);
    return Number.isSafeInteger(number) ? number : undefined;
  },
  bigint: wholeText,
  decimal: textLike(/^-?\d+(?:\.\d+)?$/),
  float: (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined),
  // MariaDB has none of its own: it is a number there.
  boolean: (value) => (value === true || value === false ? value : [false, true][Number(value)]),
  date: textLike(date),
  time: textLike(time),
  datetime: (value) => momentOf(value, (day, clock, part) => `${day}T${clock}.${part}Z`),
  localDatetime: (value) => momentOf(value, (day, clock, part) => (part === "000" ? `${day}T${clock}` : undefined)),
  json(value) {
    try {
      const found: unknown = typeof value === "string" ? JSON.parse(value) : undefined;
      return isWhole(found) ? found : undefined;
    } catch {
      return undefined; // Its error quotes the text, so it goes no further.
    }
  },
};

function momentOf(value: unknown, write: (day: string, clock: string, part: string) => string | undefined) {
  const [, day = "", clock = "", part = ""] = (typeof value === "string" && moment.exec(value)) || [];
  return date.test(day) && time.test(clock) ? write(day, clock, part.padEnd(3, "0")) : undefined;
}

/** A number such as 1e400 would come out as Infinity. */
const isWhole = (value: unknown): value is Json =>
  typeof value === "object" && value !== null
    ? Object.values(value).every(isWhole)
    : value !== undefined && (typeof value !== "number" || Number.isFinite(value));
