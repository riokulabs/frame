// The collections of an app and their fields as a text for TypeScript (RFC 46 rules 6, 7 and 15 to 21).
import { type AnyCollection, collectionIn, relationsOf } from "./conditions/conditions.ts";
import type { Collection, Field, Model } from "./model.ts";

/** What every record has. Nobody gives it. */
const kept = [
  'readonly "id": Kinds["id"];',
  'readonly "version": Kinds["integer"];',
  'readonly "createdAt": Kinds["datetime"];',
  'readonly "createdBy": Kinds["id"] | null;',
  'readonly "updatedAt": Kinds["datetime"];',
  'readonly "updatedBy": Kinds["id"] | null;',
];
const counted: ReadonlySet<Field["type"]> = new Set(["integer", "bigint", "decimal"]);

/** A name or an option can hold every character. TypeScript ends a text at these two, which JSON leaves as they are. */
const literal = (text: string): string =>
  JSON.stringify(text).replace(/[\u2028\u2029]/g, (found) => `\\u${found.charCodeAt(0).toString(16)}`);
const oneOf = (texts: readonly string[]): string => texts.map(literal).join(" | ") || "never";
const block = (lines: readonly string[]): string => `{\n${lines.map((line) => `        ${line}\n`).join("")}      }`;

type Part = "record" | "create" | "update";

function typeOf(field: Field, part: Part): string {
  switch (field.type) {
    case "enum":
      return oneOf(field.options);
    case "state":
      return oneOf(field.states.map(({ name }) => name));
    case "file":
      return "unknown";
    case "relation": {
      if (!("many" in field)) {
        return 'Kinds["id"] | Unavailable';
      }
      const list = 'readonly Kinds["id"][]';
      const changes = `{ add: ${list}; remove?: ${list} } | { add?: ${list}; remove: ${list} }`;
      return part === "update" ? `${list} | ${changes}` : list;
    }
    case "decimal":
    case "money": {
      const exact = field.type === "decimal" ? "Decimal" : "Money";
      return `Kinds["${field.type}"]${part === "record" ? "" : ` | ${exact}`}`;
    }
    default:
      return `Kinds["${field.type}"]`;
  }
}

/** `null` stands for a value that is missing. A state and a number are always there, and several links are a list. */
const canBeNull = (field: Field): boolean => "required" in field && !field.required && field.type !== "file";
const isNeeded = (field: Field): boolean =>
  "required" in field && field.required && !("default" in field && field.default !== undefined);

function lineOf(field: Field, part: Part): string {
  const start = part === "record" ? "readonly " : "";
  const mark = part === "update" || (part === "create" && !isNeeded(field)) ? "?" : "";
  return `${start}${literal(field.name)}${mark}: ${typeOf(field, part)}${canBeNull(field) ? " | null" : ""};`;
}

function entryOf(collection: Collection, model: Model): string {
  const { fields, mode } = collection;
  const given = fields.filter(({ type }) => type !== "state" && type !== "number" && type !== "file");
  const linesOf = (some: readonly Field[], part: Part) => some.map((field) => lineOf(field, part));
  const isFixed = mode === "append-only";
  // Without a name in it, an object would take every name.
  const update = given.length === 0 ? "Readonly<Record<string, never>>" : block(linesOf(given, "update"));
  return entry({
    record: block([...kept, ...linesOf(fields, "record")]),
    create: block(linesOf(given, "create")),
    update: isFixed ? "never" : update,
    numbers: isFixed ? "never" : oneOf(given.filter(({ type }) => counted.has(type)).map(({ name }) => name)),
    ...stepsOf(fields),
    links: linksOf(collection, model),
  });
}

/** Where each relation leads. In a list, there can be several records. */
function linksOf(collection: AnyCollection, model: Model): string {
  const lines = relationsOf(model, collection).map(({ name, collection: target, isSingle }) => {
    const to = literal(collectionIn(model, target).name);
    return `readonly ${literal(name)}: ${isSingle ? to : `readonly [${to}]`};`;
  });
  return block(lines.toSorted());
}

/** What a step takes are the fields that it requires, and the record can have each of them already. */
function stepsOf(fields: readonly Field[]): { readonly steps?: string } {
  const lines = fields.flatMap((field) =>
    field.type === "state"
      ? field.transitions.map(({ action, require }) => {
          const taken = fields.filter(({ owner, id }) => require.some((one) => one.owner === owner && one.id === id));
          const type = taken.map((one) => `${literal(one.name)}?: ${typeOf(one, "update")};`).join(" ");
          return `${literal(action)}: ${type === "" ? "Readonly<Record<string, never>>" : `{ ${type} }`};`;
        })
      : [],
  );
  return lines.length === 0 ? {} : { steps: block(lines) };
}

const entry = (parts: Readonly<Record<Part | "numbers" | "links", string>> & { readonly steps?: string }): string =>
  `{\n${Object.entries(parts)
    .map(([name, type]) => `      ${name}: ${type};\n`)
    .join("")}    }`;

/** Only an action of the core changes one (RFC 50 rule 13). */
const entryOfCore = (collection: Collection, model: Model): string =>
  entry({
    record: block([...kept, ...collection.fields.map((field) => lineOf(field, "record"))]),
    ...{ create: "never", update: "never", numbers: "never", links: linksOf(collection, model) },
  });

/** The text of `.types/app.d.ts`. It depends on the model alone, and not on the order of its files. */
export function typesOf(model: Model): string {
  const { collections, core } = model;
  const entries = new Map([
    ...collections.map((one) => [one.name, entryOf(one, model)] as const),
    ...core.map((one) => [one.name, entryOfCore(one, model)] as const),
  ]);
  return [
    "// Written from the schema files. Do not edit it: the next start writes it again.",
    'import type { Decimal, Kinds, Money, Unavailable } from "@unpublished/sdk";',
    'declare module "@unpublished/sdk" {',
    "  interface Registry {",
    ...[...entries.keys()].sort().map((name) => `    ${literal(name)}: ${entries.get(name)};`),
    "  }",
    "}",
    "",
  ].join("\n");
}

/**
 * The text of the file with types beside the code of a migration: the fields of each collection before it and after it. A later schema
 * changes nothing in it, so that the code still compiles then.
 */
export function typesOfMigration(before: readonly Collection[], after: readonly Collection[]): string {
  const shared = (some: readonly Collection[], others: readonly Collection[]) =>
    some.filter(({ owner, id }) => others.some((one) => one.owner === owner && one.id === id));
  const side = (name: string, collections: readonly Collection[], part: Part) => [
    `export interface ${name} {`,
    ...collections
      .toSorted((one, other) => (one.name < other.name ? -1 : 1))
      .flatMap((one) => [
        `  readonly ${literal(one.name)}: {`,
        ...one.fields.map((field) => {
          const mayBeNull = part === "record" || canBeNull(field) ? " | null" : "";
          return `    readonly ${literal(field.name)}: ${typeOf(field, part)}${mayBeNull};`;
        }),
        "  };",
      ]),
    "}",
  ];
  const sides = [
    ...side("Before", shared(before, after), "record"),
    "",
    ...side("After", shared(after, before), "create"),
    "",
  ].join("\n");
  const used = ["Decimal", "Kinds", "Money", "Unavailable"].filter((name) =>
    new RegExp(`\\b${name}\\b`, "u").test(sides),
  );
  return [
    "// Written by `migrate plan` from the schema before and after this migration. Do not edit it.",
    ...(used.length === 0 ? [] : [`import type { ${used.join(", ")} } from "@unpublished/sdk";`]),
    "",
    sides,
  ].join("\n");
}
