// `routes`: shows every route of the app, or the rules around one of them in their order.
import { closestName, safeText, safeValue } from "@unpublished/contracts";
import { type CliAnswer, failed } from "../answer.ts";
import { forAppCode, has, inChild, isTexts } from "../child.ts";
import type { Command } from "../options.ts";
import { program } from "../program.ts";

type ShownRule = {
  address: string;
  file: string;
  /** Empty, if the rule names none. */
  roles: string[];
  hasCode: boolean;
  /** Otherwise it depends on what somebody asks for, as with "/internal/*" and the route "GET /:area/list". */
  isForAll: boolean;
};
type ShownRoute = {
  name: string;
  file: string;
  isOpen: boolean;
  roles: string[];
  /** The right that a caller needs. The route is an action with this name. */
  right: string | null;
  /** The key of the plugin that brings it. */
  plugin: string | null;
  /** The role with which it reads and changes, in place of its caller. */
  runsAs: string | null;
  rules: ShownRule[];
};
/** One that a plugin brings and the app has not opened. */
type ClosedRoute = { name: string; plugin: string };
/** One that a plugin answers. `extendedIn`: the files of the app that add to its answer. */
type PluginRoute = { name: string; plugin: string; extendedIn: string[] };
export type RoutesResult = { routes: ShownRoute[]; closed: ClosedRoute[]; ofPlugins: PluginRoute[] };

const isText = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const listOf =
  <Entry>(fits: (value: unknown) => value is Entry) =>
  (value: unknown): value is Entry[] =>
    Array.isArray(value) && value.every(fits);
const isRule = (value: unknown): value is ShownRule =>
  has(value, { address: isText, file: isText, roles: isTexts, hasCode: isBoolean, isForAll: isBoolean });
const isRoute = (value: unknown): value is ShownRoute =>
  has(value, {
    name: isText,
    file: isText,
    isOpen: isBoolean,
    roles: isTexts,
    right: (name) => name === null || isText(name),
    plugin: (key) => key === null || isText(key),
    runsAs: (role) => role === null || isText(role),
    rules: listOf(isRule),
  });
const isClosed = (value: unknown): value is ClosedRoute => has(value, { name: isText, plugin: isText });
const isOfPlugin = (value: unknown): value is PluginRoute =>
  has(value, { name: isText, plugin: isText, extendedIn: isTexts });
const isResult = (value: unknown): value is RoutesResult =>
  has(value, { routes: listOf(isRoute), closed: listOf(isClosed), ofPlugins: listOf(isOfPlugin) });

const namesIn = (roles: readonly string[]) => roles.map(safeText).join(", ");
function whoMayCall({ isOpen, roles, right, runsAs }: ShownRoute): string {
  if (isOpen) {
    return `anyone${runsAs === null ? ", reads no records" : ""}`;
  }
  const needs = [
    ...(roles.length === 0 ? [] : [`the role ${namesIn(roles)}`]),
    ...(right === null ? [] : [`the right ${safeValue(right)}`]),
  ];
  return needs.length === 0 ? "every member" : `members with ${needs.join(" and ")}`;
}

const whereItIs = ({ plugin, file }: ShownRoute) =>
  plugin === null ? `in ${safeText(file)}` : `of the plugin ${safeText(plugin)}`;

const ruleInWords = ({ address, file, roles, hasCode, isForAll }: ShownRule, index: number) =>
  [
    `  ${index + 1}. ${safeText(address)} in ${safeText(file)}`,
    ...(roles.length === 0 ? [] : [`only for the role ${namesIn(roles)}`]),
    ...(hasCode ? ["with code"] : []),
    ...(isForAll ? [] : ["only for some of its addresses"]),
  ].join(", ");

function oneOf(answer: CliAnswer<RoutesResult>, name: string): CliAnswer<RoutesResult> {
  const { result } = answer;
  const routes = result?.routes.filter((route) => route.name === name) ?? [];
  const closed = result?.closed.filter((route) => route.name === name) ?? [];
  if (result === null || routes.length + closed.length > 0) {
    return { ...answer, result: result && { routes, closed, ofPlugins: [] } };
  }
  const names = [...result.routes, ...result.closed].map((route) => route.name);
  const close = closestName(name, names);
  return failed([
    {
      code: "cli.invalid_value",
      where: ["command line"],
      message: `The app has no route ${safeValue(name)}.`,
      fix:
        close === undefined
          ? `write it as in the code, such as "GET /hello/:name". "${program} routes" shows all.`
          : `write ${safeValue(close)} if you mean that.`,
    },
  ]);
}

export const routes: Command<RoutesResult> = {
  name: "routes",
  about: [
    "Show the routes of the app, or the rules around one of them",
    'Behind the name can stand one route as in the code, such as "GET /hello/:name". Then its rules are shown, in the',
    "order in which they run. It runs the code of the app and its plugins, so use it only for an app that you trust.",
  ],
  options: {},
  word: "route",
  async run({ folder, word }) {
    const answer = await inChild<RoutesResult>({
      module: new URL("./routes-in-child.js", import.meta.url),
      folder,
      patience: 60_000,
      isResult,
      environment: forAppCode(),
    });
    return word === undefined || !answer.ok ? answer : oneOf(answer, word);
  },
  inWords({ routes: all, closed, ofPlugins }) {
    return [
      ...(all.length === 0 && closed.length === 0 ? ["The app has no routes of its own."] : []),
      ...all.flatMap((route) => [
        `${safeText(route.name)} ${whereItIs(route)}, for ${whoMayCall(route)}${route.runsAs === null ? "" : `, runs as ${safeText(route.runsAs)}`}`,
        ...route.rules.map(ruleInWords),
      ]),
      ...closed.map(
        ({ name, plugin }) =>
          `${safeText(name)} of the plugin ${safeText(plugin)}, closed: the app has not opened it in "mayOpen"`,
      ),
      ...ofPlugins.map(
        ({ name, plugin, extendedIn }) =>
          `${safeText(name)} of the plugin ${safeText(plugin)}${extendedIn.length === 0 ? "" : `, with more from ${extendedIn.map(safeText).join(", ")}`}`,
      ),
    ];
  },
};
