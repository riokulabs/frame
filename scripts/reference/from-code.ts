// Reads what the reference is made from: the settings, the commands, the log events and the types of fields, as the built
// packages have them. So `node --run build` comes first.
import { join } from "node:path";
import type { Lists } from "./pages.ts";

interface Setting {
  readonly type: string;
  readonly enum?: readonly string[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly default?: unknown;
  readonly secret?: boolean;
  readonly form?: { readonly described: string };
  readonly items?: { readonly form?: { readonly described: string } };
}
interface Command {
  readonly name: string;
  readonly about: readonly string[];
  readonly word?: string;
  readonly makesApp?: string;
}
type Options = Readonly<Record<string, { readonly type: string; readonly needed?: boolean; readonly help: string }>>;
interface Allowed {
  readonly allowed: string;
}
interface FieldType {
  readonly needed: Readonly<Record<string, Allowed>>;
  readonly optional: Readonly<Record<string, Allowed>>;
}
interface LogEvent {
  readonly level: string;
  readonly values?: Readonly<Record<string, string | readonly string[]>>;
}

/** These modules are no part of what a package exports, so nothing but this script and its check reads them. */
export async function listsIn(root: string): Promise<Lists> {
  const load = (path: string) => import(join(root, "packages/core", path));
  const [settings, environment, commands, options, events, types] = await Promise.all([
    load("kernel/dist/settings/core-settings.js"),
    load("kernel/dist/settings/environment.js"),
    load("cli/dist/commands/commands.js"),
    load("cli/dist/options.js"),
    load("runtime/dist/observe/events.js"),
    load("schema/dist/check/field-types.js"),
  ]);
  const properties: Readonly<Record<string, Setting>> = settings.coreWith().properties;
  const later: readonly unknown[] = types.laterTypes;
  return {
    settings: Object.entries(properties).map(([name, setting]) => ({
      name,
      cells: [`\`${environment.variableOf("core", name)}\``, valuesOf(setting), defaultOf(setting)],
    })),
    commands: (commands.commands as readonly Command[]).map((command) => ({
      ...{ name: command.name, about: command.about },
      usage: usageOf(command),
      options: Object.entries(options.optionsOf(command) as Options).map(([name, { type, needed, help }]) => ({
        name: `--${name}${type === "string" ? " <value>" : ""}`,
        cells: [needed ? "yes" : "no", inMarkdown(help)],
      })),
    })),
    events: Object.entries(events.events as Readonly<Record<string, LogEvent>>).map(
      ([name, { level, values = {} }]) => ({
        name,
        cells: [level, eventValues(values)],
      }),
    ),
    types: [...(types.fieldTypes as ReadonlyMap<string, FieldType>), ["state", ofState] as const]
      .filter(([name]) => !later.includes(name))
      .map(([name, { needed, optional }]) => ({ name, cells: [settingsIn(needed), settingsIn(own(optional))] })),
  };
}

/** Of a state, the check has a file of its own. */
const ofState: FieldType = {
  needed: { initial: { allowed: "" }, states: { allowed: "" }, transitions: { allowed: "" } },
  optional: {},
};

function valuesOf({ type, enum: words, minimum, maximum, secret, form, items }: Setting): string {
  if (secret) {
    return "a secret";
  }
  if (words !== undefined) {
    return words.map((word) => `\`${word}\``).join(", ");
  }
  if (type === "integer") {
    return `${numberText(minimum)} to ${numberText(maximum)}`;
  }
  if (type === "boolean") {
    return "`true` or `false`";
  }
  const described = form?.described ?? items?.form?.described;
  return described === undefined ? "a text" : inMarkdown(`${type === "array" ? "a list, each " : ""}${described}`);
}

/** A value in quotes becomes code. Otherwise a sign such as `*` would count as Markdown. */
const inMarkdown = (text: string) => text.replaceAll(/"([^"]+)"/gu, "`$1`");

const numberText = (value: number | undefined) => (value === undefined ? "any" : String(value));

function defaultOf({ default: value }: Setting): string {
  if (value === undefined) {
    return "none";
  }
  return typeof value === "number"
    ? numberText(value)
    : `\`${typeof value === "string" ? value : JSON.stringify(value)}\``;
}

const usageOf = ({ name, word, makesApp }: Command): string =>
  `npx fw-dev ${name}${makesApp === undefined ? "" : " <folder>"}${word === undefined ? "" : ` [<${word}>]`} [options]`;

const eventValues = (values: NonNullable<LogEvent["values"]>): string =>
  Object.entries(values)
    .map(([name, type]) => `\`${name}\`${typeof type === "string" ? "" : `: ${type.join(", ")}`}`)
    .join("; ");

/** What every field takes stands above the table. `many` is checked, and then refused. */
const own = (optional: FieldType["optional"]) =>
  Object.fromEntries(
    Object.entries(optional).filter(([name]) => !["personal", "required", "default", "many"].includes(name)),
  );

const settingsIn = (settings: FieldType["needed"]): string =>
  Object.keys(settings)
    .map((name) => `\`${name}\``)
    .join(", ");
