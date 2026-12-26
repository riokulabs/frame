// What the files of an app define or export and that has no effect. Nobody would notice that, and a hook or a restriction
// that is lost without a word leaves open what it should protect.
import {
  type ActionProblem,
  type Defined,
  type EntryProblem,
  type LoadedApp,
  type LoadProblem,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { shownPath } from "@unpublished/kernel";
import { folders, type OwnCode } from "./own-code.ts";

const inFolders = `${folders
  .slice(0, -1)
  .map((name) => `${name}/`)
  .join(", ")} or ${folders.at(-1)}/`;

const codes: Readonly<Record<Defined["kind"], string>> = {
  action: "action.invalid_definition",
  hook: "action.invalid_hook",
  job: "job.invalid_definition",
  on: "job.invalid_definition",
  route: "route.invalid",
  around: "around.invalid",
  extend: "route.invalid",
  replace: "route.invalid",
  remove: "route.invalid",
  service: "service.invalid",
  singleton: "service.invalid",
  role: "access.invalid_rule",
  restriction: "access.invalid_rule",
  attribute: "access.invalid_rule",
};

const rules: readonly string[] = ["role", "restriction", "attribute"];

export function withoutEffect(
  { entries, others, defined }: OwnCode,
  holdsSecret: LoadedApp["holdsSecret"],
): {
  readonly problems: readonly (ActionProblem | EntryProblem | LoadProblem)[];
  /** Whether something is lost that an access rule could name. Then a mistake there could be none. */
  readonly areNamesMissing: boolean;
} {
  const exported = new Set([...entries.map(({ definition }) => definition), ...others.map(({ value }) => value)]);
  const lost = defined.filter(({ definition }) => !exported.has(definition));
  const unknown = Map.groupBy(others, ({ file }) => file);
  const problems = [
    ...[...unknown].map(([file, all]) =>
      unknownIn(
        file,
        all.map(({ name }) => name).filter((name) => !holdsSecret(name)),
      ),
    ),
    ...lost.map((one) => lostOne(one, holdsSecret)),
  ];
  return { problems, areNamesMissing: lost.some(({ kind }) => !rules.includes(kind)) };
}

function unknownIn(file: string, names: readonly string[]): LoadProblem {
  const which = names.length === 0 ? "something" : names.map(safeValue).join(", ");
  return {
    ...{ code: "app.unexpected_file", plugins: [], where: [shownPath(file)] },
    message: `This file exports ${which}, and no function of the framework gave that, so it would have no effect.`,
    fix: `write it with the function for it, such as defineAction, defineHook, defineRole, route, around, service or singleton. What files only share stands outside of ${inFolders}.`,
  };
}

function lostOne(
  { kind, name, file }: OwnCode["defined"][number],
  holdsSecret: LoadedApp["holdsSecret"],
): ActionProblem | EntryProblem {
  const shown = typeof name === "string" && !holdsSecret(name) ? [name] : [];
  const problem = {
    message: `This file defines the ${[kind, ...shown.map(safeValue)].join(" ")}, and no file exports it, so it would have no effect.`,
    where: [safeText(file)],
    fix: `export it from a file in ${inFolders}, or take it out. What several of them share is a plain object or a function, and no finished definition.`,
  };
  const code = codes[kind];
  return code === "action.invalid_definition" ? { code, actions: shown, ...problem } : { code, ...problem };
}
