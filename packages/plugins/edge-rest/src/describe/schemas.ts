// What an input takes and an answer holds, as JSON Schema for the description (RFC 37 rules 32 to 34).
// An input that is good is never refused by its schema, because a program may check it before it asks. What a schema
// cannot say about a value stands in the text of the field.
import type { CatalogAction, CatalogField, DescribedCollection } from "@unpublished/sdk";

export interface Schema {
  readonly type?: string | readonly string[];
  readonly description?: string;
  readonly format?: string;
  readonly pattern?: string;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly default?: unknown;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly items?: Schema;
  readonly minItems?: number;
  readonly uniqueItems?: boolean;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly minProperties?: number;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
  readonly anyOf?: readonly Schema[];
  readonly $ref?: string;
}

const safe = Number.MAX_SAFE_INTEGER;
const day = "[1-9][0-9]{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])";
const clock = "(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]";
const existingDay = "The day has to exist.";
const asWhole = "It is replaced as a whole, so send all its parts.";
const chosenId =
  "The ID of the new record, if you choose it yourself: of version 7. If the request is sent twice with it, one record is " +
  "saved.";
const clean = "No zero character, no half of a character, and at most 30 combining marks in a row.";

/** From here on, two characters can become one in the form NFC, and only then is the length counted. */
const joinable = "[^\\u0000-\\u02ff]";

const object = (properties: Readonly<Record<string, Schema>>, more: Schema = {}): Schema => ({
  ...{ type: "object", properties },
  ...more,
});
const closed = (properties: Readonly<Record<string, Schema>>, required: readonly string[]): Schema => ({
  ...object(properties, required.length === 0 ? {} : { required }),
  additionalProperties: false,
});
const sentences = (...texts: readonly (string | undefined)[]): Schema => {
  const description = texts.filter((text) => text !== undefined && text !== "").join(" ");
  return description === "" ? {} : { description };
};

const datetime: Schema = {
  ...{ type: "string", format: "date-time", pattern: `^${day}T${clock}(?:\\.[0-9]{1,3})?Z$` },
  description: existingDay,
};
function decimal(precision: number, scale: number): Schema {
  const before = precision - scale;
  const whole = before === 0 ? "0" : `(?:0|[1-9][0-9]{0,${before - 1}})`;
  const behind = scale === 0 ? "" : `(?:\\.[0-9]{1,${scale}})?`;
  return { type: "string", pattern: `^-?${whole}${behind}$`, description: "Zero has no minus." };
}

type Settings = CatalogField["settings"];
type Kind = CatalogField["type"];

/** The values that an input takes, without what holds for every type. */
const inputs: Readonly<Record<Kind, (settings: Settings) => Schema>> = {
  string: ({ max }) => ({
    ...{ type: "string", anyOf: [{ maxLength: max as number }, { pattern: joinable }] },
    description: `At most ${max} characters, counted in the form NFC. ${clean}`,
  }),
  text: () => ({ type: "string", description: `At most 1,000,000 bytes in UTF-8, counted in the form NFC. ${clean}` }),
  integer: ({ min = -safe, max = safe }) => ({ type: "integer", minimum: min as number, maximum: max as number }),
  number: () => ({ type: "integer" }),
  float: () => ({ type: "number" }),
  bigint: () => ({
    ...{ type: "string", pattern: "^(?:0|-?[1-9][0-9]{0,18})$" },
    description: `A whole number from ${-(2n ** 63n)} to ${2n ** 63n - 1n}.`,
  }),
  decimal: ({ precision, scale }) => decimal(precision as number, scale as number),
  boolean: () => ({ type: "boolean" }),
  enum: ({ options }) => ({ type: "string", enum: options as readonly string[] }),
  state: ({ states }) => ({ type: "string", enum: states as readonly string[] }),
  date: () => ({ type: "string", format: "date", pattern: `^${day}$`, description: existingDay }),
  time: () => ({ type: "string", pattern: `^${clock}$` }),
  datetime: () => datetime,
  id: ({ collection, new: isNew }) => ({
    ...{ type: "string", format: "uuid" },
    pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    description: isNew === true ? chosenId : `The ID of a record of ${collection}.`,
  }),
  file: () => ({ ...inputs.id({}), description: "The ID of a file that was sent before." }),
  money: () => ({
    ...closed({ amount: decimal(19, 4), currency: { type: "string", pattern: "^[A-Z]{3}$" } }, ["amount", "currency"]),
    description: asWhole,
  }),
  zonedDatetime: () => ({
    ...closed(
      {
        local: { type: "string", pattern: `^${day}T${clock}$`, description: existingDay },
        zone: { type: "string", pattern: "^[A-Za-z]", description: "The name of a time zone, such as Europe/Berlin." },
      },
      ["local", "zone"],
    ),
    description: asWhole,
  }),
  period: () => ({
    ...closed({ start: datetime, end: { ...datetime, type: ["string", "null"] } }, ["start", "end"]),
    description: `The end is later than the start, or null. ${asWhole}`,
  }),
};

/** A field with several links or files. `hasRecord`: there is something to add to and to remove from. */
function several({ notEmpty }: CatalogField, one: Schema, hasRecord: boolean): Schema {
  const list: Schema = { type: "array", items: one, uniqueItems: true };
  const whole: Schema = notEmpty ? { ...list, minItems: 1 } : list;
  return hasRecord
    ? {
        anyOf: [whole, { ...closed({ add: list, remove: list }, []), minProperties: 1 }],
        description: "A list replaces all. An object adds and removes single ones, and no ID stands in both.",
      }
    : whole;
}

function inputField(field: CatalogField, hasRecord: boolean): Schema {
  const { type, settings, nullable, notEmpty } = field;
  const value = inputs[type](settings);
  if (settings.many === true) {
    return several(field, value, hasRecord);
  }
  return {
    ...value,
    ...(notEmpty && value.type === "string" ? { minLength: 1 } : {}),
    ...(nullable ? orNull(value) : {}),
    ...(Object.hasOwn(settings, "default") ? { default: settings.default } : {}),
  };
}

const orNull = ({ type, enum: options }: Schema): Schema => ({
  type: [type as string, "null"],
  ...(options === undefined ? {} : { enum: [...options, null] }),
});

/** The body of an action. The target stands in the address, and the version in the header `If-Match` (rules 9 and 11). */
export function inputSchema({ input, target, takesVersion }: CatalogAction): Schema {
  const fields = Object.entries(input).filter(([name]) => name !== target);
  const properties = fields.map(([name, field]) => [name, inputField(field, target !== undefined)] as const);
  const seen: Schema = {
    ...{ type: "integer", minimum: 1, maximum: safe },
    description:
      "The edit_version that you saw last. It cannot stand beside the header If-Match, which holds the version.",
  };
  return closed(
    Object.fromEntries([...properties, ...(takesVersion ? [["expectedEditVersion", seen] as const] : [])]),
    fields.filter(([, { required }]) => required).map(([name]) => name),
  );
}

const names = (list: unknown): string => (list as readonly string[]).join(", ");
const today = (what: string, list: unknown) => ({
  ...{ type: "string", description: `One of these ${what}: ${names(list)}. Others can come.` },
});

/** What an answer holds. A limit here would make each larger one a change that breaks a program (rule 32). */
const outputs: Readonly<Record<Kind, (settings: Settings) => Schema>> = {
  ...{ string: () => ({ type: "string" }), text: () => ({ type: "string" }) },
  ...{ integer: () => ({ type: "integer" }), number: () => ({ type: "integer" }), float: () => ({ type: "number" }) },
  bigint: () => ({ type: "string", description: "A whole number, as a text." }),
  decimal: () => ({ type: "string", description: "A decimal number, as a text." }),
  boolean: () => ({ type: "boolean" }),
  enum: ({ options }) => today("options", options),
  state: ({ states }) => today("states", states),
  date: () => ({ type: "string", format: "date" }),
  time: () => ({ type: "string", description: "A time, as HH:MM:SS." }),
  datetime: () => ({ type: "string", format: "date-time" }),
  id: ({ collection }) => ({ type: "string", format: "uuid", description: `The ID of a record of ${collection}.` }),
  file: () => ({ type: "string", format: "uuid", description: "The ID of a file." }),
  money: () => object({ amount: outputs.decimal({}), currency: { type: "string" } }),
  zonedDatetime: () => object({ local: { type: "string" }, zone: { type: "string" } }),
  period: () => object({ start: outputs.datetime({}), end: { type: ["string", "null"], format: "date-time" } }),
};

const openText = "New fields can come, and one that you may not see is left out.";

/** The output of an action. None of it is certain: what somebody may not read is left out (rule 33). */
export function outputSchema({ output }: CatalogAction): Schema {
  const properties = Object.entries(output).map(([name, field]) => {
    const value = outputs[field.type](field.settings);
    return [name, field.nullable ? { ...value, ...orNull(value) } : value] as const;
  });
  const hidden: Schema = { type: "boolean", description: "True if something was left out that you may not see." };
  return { ...object(Object.fromEntries([...properties, ["hidden", hidden]])), ...sentences(openText) };
}

const unavailable: Schema = {
  ...object({ unavailable: { const: true } }, { required: ["unavailable"] }),
  description: "There is none that you may see.",
};
/** What `include` brings of several related records. */
const pageOf = (record: Schema): Schema =>
  object({ records: { type: "array", items: record }, more: { type: "boolean" } });

/** A record in an answer. `refTo` gives where the records of another collection are described, if they can be read. */
export function recordSchema(
  { fields, relations }: DescribedCollection,
  refTo: (collection: string) => string | undefined,
): Schema {
  const included = (name: string): Schema[] => {
    const $ref = Object.hasOwn(relations, name) ? refTo(relations[name]?.collection ?? "") : undefined;
    return $ref === undefined ? [] : [{ $ref }];
  };
  const inRecord = ([name, field]: [string, CatalogField]): [string, Schema] => {
    const value = outputs[field.type](field.settings);
    const canBeEmpty = field.nullable || !field.required;
    if (!Object.hasOwn(relations, name)) {
      return [name, canBeEmpty ? { ...value, ...orNull(value) } : value];
    }
    if (field.settings.many === true) {
      const list: Schema = { type: "array", items: value };
      return [name, { anyOf: [list, ...included(name).map(pageOf)] }];
    }
    const empty: Schema[] = canBeEmpty ? [{ type: "null" }] : [];
    return [name, { anyOf: [value, unavailable, ...included(name), ...empty] }];
  };
  const fromOutside = Object.keys(relations)
    .filter((name) => !Object.hasOwn(fields, name))
    .flatMap((name) => included(name).map((record) => [name, pageOf(record)] as const));
  const restricted: Schema = {
    ...{ type: "array", items: { type: "string" } },
    description: "The names of the fields that you asked for and may not read.",
  };
  const moreHidden: Schema = {
    ...{ type: "array", items: { type: "string" } },
    description: "The names of the fields with several links that lead to other records too, which you may not see.",
  };
  const beside: [string, Schema][] = [
    ["restricted", restricted],
    ...(Object.values(fields).some(({ settings }) => settings.many === true)
      ? [["moreHidden", moreHidden] as [string, Schema]]
      : []),
  ];
  return {
    ...object(Object.fromEntries([...Object.entries(fields).map(inRecord), ...fromOutside, ...beside])),
    ...{ required: ["id", "version"], ...sentences(openText) },
  };
}
