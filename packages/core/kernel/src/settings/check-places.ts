// The settings of all plugins as one place gives them: the configuration or the file (RFC 10 rules 11, 12, 17 and 18).
import { closestName } from "@unpublished/contracts";
import { quoted, shownSteps } from "../shown.ts";
import { type Checked, checkGiven, checkOfComputer, type KnownPlugin, type Target } from "./check-given.ts";
import { choiceProblem, type SettingsProblem, takeOut } from "./problem.ts";

type Fields = Readonly<Record<string, unknown>>;

export interface Given {
  /** Undefined for a name that no plugin states, and for a part that is no object. */
  target: Target | undefined;
  checked: Checked;
}

const wrong = (problem: SettingsProblem): Given => ({
  target: undefined,
  checked: { ok: false, problems: [problem] },
});

const sorted = (fields: Fields) => Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1));

function checkPart(plugin: KnownPlugin, part: unknown, before: string, isOfComputer: boolean): Given[] {
  const { name, key, properties } = plugin;
  if (typeof part !== "object" || part === null || Array.isArray(part)) {
    return [
      wrong({
        code: "settings.invalid_value",
        plugins: [name],
        message: `The settings of ${key} are not in an object.`,
        where: [before],
        fix: 'write an object with the names of its settings, such as { "port": 587 }.',
      }),
    ];
  }
  const absent = Object.keys(properties).filter((setting) => !Object.hasOwn(part, setting));
  return sorted(part as Fields).map(([setting, value]) => {
    const where = before + shownSteps([setting]);
    if (Object.hasOwn(properties, setting)) {
      const target = { plugin, setting };
      return { target, checked: (isOfComputer ? checkOfComputer : checkGiven)(target, value, where) };
    }
    return wrong({
      code: "settings.unknown",
      plugins: [name],
      message: `${key} has no setting ${quoted(setting)}.`,
      where: [where],
      fix: takeOut(closestName(setting, absent)),
    });
  });
}

/**
 * Sorted by key and then by name. Nothing is said about the plugins with the keys `unchecked`. `isOfComputer` says that
 * the place belongs to one computer, and not to the app.
 */
export function checkPlaces(
  settings: Fields,
  before: string,
  plugins: readonly KnownPlugin[],
  unchecked: readonly string[],
  isOfComputer: boolean,
): Given[] {
  const byKey = new Map(plugins.map((plugin) => [plugin.key, plugin]));
  const absent = [...byKey.keys(), ...unchecked].filter((key) => !Object.hasOwn(settings, key));
  return sorted(settings).flatMap(([key, part]) => {
    const where = before + shownSteps([key]);
    const plugin = byKey.get(key);
    if (plugin !== undefined) {
      return checkPart(plugin, part, where, isOfComputer);
    }
    if (unchecked.includes(key)) {
      return [];
    }
    const choice = isOfComputer ? choiceProblem(key, where) : undefined;
    return wrong(
      choice ?? {
        code: "settings.unknown",
        plugins: [],
        message: `No plugin of this app has the key ${quoted(key)}.`,
        where: [where],
        fix: takeOut(closestName(key, absent)),
      },
    );
  });
}
