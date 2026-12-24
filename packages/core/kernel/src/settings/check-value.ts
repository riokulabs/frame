// Whether a value fits what a plugin says about its setting (RFC 10 rules 19 to 23).
import { safeValue } from "@unpublished/contracts";

/** What a text has to look like. */
export interface TextForm {
  readonly pattern: Pick<RegExp, "test">;
  /** What stands after "write" in a problem. */
  readonly described: string;
}

interface StringSetting {
  type: "string";
  /** Only for the framework. No manifest can state one: `checkStatement` does not know the word. */
  form?: TextForm;
  minLength?: number;
  maxLength?: number;
  enum?: readonly string[];
}
interface NumberSetting {
  type: "number" | "integer";
  minimum?: number;
  maximum?: number;
}
export type ItemSetting = StringSetting | NumberSetting | { type: "boolean" };
export type ValueSetting = ItemSetting | { type: "array"; items: ItemSetting; minItems?: number; maxItems?: number };

export interface Misfit {
  /** The entry of a list that is wrong, or undefined for the value as a whole. */
  item?: number;
  /** What is allowed there. It never says what stands there. */
  allowed: string;
}

/** Rule 23: such a text would be taken for a secret. */
export const isReference = (value: unknown): boolean => typeof value === "string" && /^(?:env|file):/.test(value);

const within = (size: number, least = Number.NEGATIVE_INFINITY, most = Number.POSITIVE_INFINITY) =>
  size >= least && size <= most;

/** For example " of at least 1 character", or nothing without a limit. */
function sizes(least: number | undefined, most: number | undefined, [one, many]: readonly [string, string]): string {
  const unit = (last: number) => (last === 1 ? one : many);
  if (least !== undefined && most !== undefined) {
    return ` of ${least} to ${most} ${unit(most)}`;
  }
  if (least !== undefined) {
    return ` of at least ${least} ${unit(least)}`;
  }
  return most === undefined ? "" : ` of at most ${most} ${unit(most)}`;
}

function bounds(least: number | undefined, most: number | undefined): string {
  if (least !== undefined && most !== undefined) {
    return ` from ${least} to ${most}`;
  }
  if (least !== undefined) {
    return ` of at least ${least}`;
  }
  return most === undefined ? "" : ` of at most ${most}`;
}

function fitsItem(setting: ItemSetting, value: unknown): boolean {
  switch (setting.type) {
    case "string":
      return (
        typeof value === "string" &&
        within([...value].length, setting.minLength, setting.maxLength) &&
        (setting.enum?.includes(value) ?? true) &&
        (setting.form?.pattern.test(value) ?? true) &&
        !isReference(value)
      );
    case "boolean":
      return typeof value === "boolean";
    default:
      return (
        (setting.type === "integer" ? Number.isSafeInteger(value) : Number.isFinite(value)) &&
        within(value as number, setting.minimum, setting.maximum)
      );
  }
}

const mostShown = 20;

/** Only the first ones, because each wrong entry of a list names them again. */
function firstOf(options: readonly string[]): string {
  const shown = options.slice(0, mostShown).map(safeValue).join(", ");
  return options.length > mostShown ? `${shown} and ${options.length - mostShown} more` : shown;
}

function describeItem(setting: ItemSetting): string {
  switch (setting.type) {
    case "string": {
      if (setting.form !== undefined) {
        return setting.form.described;
      }
      const options = setting.enum === undefined ? "" : `, one of ${firstOf(setting.enum)}`;
      const length = sizes(setting.minLength, setting.maxLength, ["character", "characters"]);
      return `a text${length}${options === "" ? ' that does not start with "env:" or "file:"' : options}`;
    }
    case "boolean":
      return "true or false";
    default:
      return `a ${setting.type === "integer" ? "whole " : ""}number${bounds(setting.minimum, setting.maximum)}`;
  }
}

/** `value` is as JSON gives it. A list has one misfit for each entry that is wrong. */
export function checkValue(setting: ValueSetting, value: unknown): Misfit[] {
  if (setting.type !== "array") {
    return fitsItem(setting, value) ? [] : [{ allowed: describeItem(setting) }];
  }
  const { items, minItems, maxItems } = setting;
  if (!Array.isArray(value) || !within(value.length, minItems, maxItems)) {
    return [{ allowed: `a list${sizes(minItems, maxItems, ["entry", "entries"])}` }];
  }
  return value.flatMap((entry, item) => (fitsItem(items, entry) ? [] : [{ item, allowed: describeItem(items) }]));
}
