// Settings from the variables of the environment and of `.env` (RFC 10 rules 14, 17, 18, 24 and 25).
import { closestName, safeText } from "@unpublished/contracts";
import { quoted } from "../shown.ts";
import { type Checked, checkOfComputer, type KnownPlugin, type Target } from "./check-given.ts";
import type { Setting } from "./check-statement.ts";
import type { Fault } from "./env-file.ts";
import { choiceProblem, type SettingsProblem, takeOut } from "./problem.ts";

export type Environment = Readonly<Record<string, string | undefined>>;

const start = "APP__";
const startOf = (key: string) => `${start}${key.toUpperCase().replaceAll("-", "_")}__`;

export const variableOf = (key: string, setting: string): string =>
  startOf(key) + setting.replace(/[A-Z]/g, (capital) => `_${capital}`).toUpperCase();

const wholeNumber = /^-?(?:0|[1-9][0-9]*)$/;
const jsonNumber = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/** The value that a text stands for. Undefined, which fits no setting, if it stands for none. */
function readText(type: Setting["type"], text: string): unknown {
  switch (type) {
    case "string":
      return text === "" ? undefined : text;
    case "boolean":
      return new Map([
        ["true", true],
        ["false", false],
      ]).get(text);
    case "array":
      try {
        return JSON.parse(text);
      } catch {
        return undefined;
      }
    default:
      return (type === "integer" ? wholeNumber : jsonNumber).test(text) ? Number(text) : undefined;
  }
}

function checkVariable(where: string, given: string | Fault, target: Target): Checked {
  if (typeof given !== "string") {
    const { plugin, setting } = target;
    const problem: SettingsProblem = {
      code: "settings.invalid_value",
      plugins: [plugin.name],
      message: `"${setting}" of ${plugin.key} cannot be read: ${given.reason}.`,
      where: [where],
      fix: given.fix,
    };
    return { ok: false, problems: [problem] };
  }
  const text = given;
  const type = target.plugin.properties[target.setting]?.type ?? "string";
  const hint = text === "" ? ", and not nothing" : type === "array" ? ', written as JSON, such as ["a", "b"]' : "";
  return checkOfComputer(target, readText(type, text), where, hint);
}

export interface FromEnvironment {
  /** Undefined for a variable that no setting has. */
  target: Target | undefined;
  checked: Checked;
}

export interface Variables {
  readonly from: "environment" | ".env";
  readonly variables: Environment;
  readonly faults?: ReadonlyMap<string, Fault>;
}

/** What the variables give, sorted by their names. Nothing is said about the plugins with the keys `unchecked`. */
export function readEnvironment(
  { from, variables, faults = new Map() }: Variables,
  plugins: readonly KnownPlugin[],
  unchecked: readonly string[],
): FromEnvironment[] {
  const targets = new Map(
    plugins.flatMap((plugin) =>
      Object.keys(plugin.properties).map((setting) => [variableOf(plugin.key, setting), { plugin, setting }] as const),
    ),
  );
  const all: [string, string | Fault | undefined][] = [...Object.entries(variables), ...faults];
  const given = all
    .filter((entry): entry is [string, string | Fault] => entry[0].startsWith(start) && entry[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const names = new Set(given.map(([variable]) => variable));
  const absent = [...targets.keys()].filter((variable) => !names.has(variable));
  // The longest one first, because "a-" and "a" both begin like "a-".
  const owners = [...plugins, ...unchecked.map((key) => ({ key, name: undefined }))]
    .map(({ key, name }) => ({ begin: startOf(key), name }))
    .sort((a, b) => b.begin.length - a.begin.length);
  return given.flatMap(([variable, value]): FromEnvironment[] => {
    const where = `${from}: ${safeText(variable)}`;
    const target = targets.get(variable);
    if (target !== undefined) {
      return [{ target, checked: checkVariable(where, value, target) }];
    }
    const owner = owners.find(({ begin }) => variable.startsWith(begin));
    if (owner !== undefined && owner.name === undefined) {
      return [];
    }
    const [name = ""] = variable.slice(start.length).split("__");
    const choice = owner === undefined ? choiceProblem(name.toLowerCase(), where) : undefined;
    const problem = choice ?? {
      code: "settings.unknown" as const,
      plugins: owner?.name === undefined ? [] : [owner.name],
      message: `No setting of this app has the variable ${quoted(variable)}.`,
      where: [where],
      fix: takeOut(closestName(variable, absent)),
    };
    return [{ target: undefined, checked: { ok: false, problems: [problem] } }];
  });
}
