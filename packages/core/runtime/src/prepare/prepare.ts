// Turns the folder of an app into everything that a running app needs (RFC 20). It asks no database.
import { resolve } from "node:path";
import type { Access, AccessProblem } from "@unpublished/access";
import type { LoadedApp } from "@unpublished/contracts";
import { type Environment, loadApp } from "@unpublished/kernel";
import { accessOf } from "./access.ts";
import { type Catalog, catalogOf } from "./catalog.ts";
import { readOwnCode } from "./own-code.ts";
import type { AppProblem, Prepared } from "./prepared.ts";
import { type AppModel, configOf, modelOf, similarOf } from "./read-model.ts";

export type { AppProblem, Prepared, Step } from "./prepared.ts";
export { type AppModel, readModel } from "./read-model.ts";

export interface PreparedApp extends Omit<AppModel, "warnings">, Catalog, Access {
  readonly app: LoadedApp;
  /** Those of the model, then those of the access rules. */
  readonly warnings: readonly (AppModel["warnings"][number] | AccessProblem)[];
}

export interface PrepareOptions {
  /** Adds the role `test.all`. Only `testing` gives this, for an app that a test runs (RFC 33 rule 14). */
  readonly testRole?: true;
  /** With `false`, nothing from outside the app is read, and nothing is missing. For a check, never for a start. */
  readonly outside?: boolean;
}

/**
 * Gives the app, or every problem of each step that could run. It writes nothing.
 *
 * With a problem, end the process: code that was loaded may still be running.
 */
export async function prepareApp(
  appFolder: string,
  environment?: Environment,
  { testRole, outside = true }: PrepareOptions = {},
): Promise<Prepared<PreparedApp>> {
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const read = await configOf(folder);
  if (!read.ok) {
    return { ok: false, problems: read.problems, notRun: ["schema", "plugins", "code", "actions", "access"] };
  }
  const model = await modelOf(folder, read.app, read.warnings);
  const loaded = await loadApp(folder, environment, { read: read.app, outside });
  const own = await readOwnCode(folder);
  if (!model.ok || !loaded.ok || !own.ok) {
    const problems = [model, loaded, own].flatMap((step): readonly AppProblem[] => (step.ok ? [] : step.problems));
    return { ok: false, problems, notRun: ["actions", "access"], ...similarOf(read) };
  }
  const catalog = catalogOf(model.value.model, own.code, read.app, loaded.app);
  const actions = catalog.ok ? catalog.value.actions.catalog : catalog.withEveryYes;
  const access =
    actions &&
    accessOf({
      ...{ model: model.value.model, catalog: actions, own: own.code.access },
      ...{ made: own.code.made, actions: own.code, testRole },
      ...{ plugins: read.app.plugins, mayUse: read.app.config.mayUse, holdsSecret: loaded.app.holdsSecret },
    });
  if (!catalog.ok || access?.ok !== true) {
    const problems = [catalog, access].flatMap((step): readonly AppProblem[] =>
      step === undefined || step.ok ? [] : step.problems,
    );
    return { ok: false, problems, notRun: access === undefined ? ["access"] : [], ...similarOf(read) };
  }
  const warnings = [...model.value.warnings, ...access.warnings];
  return { ok: true, value: { ...model.value, ...catalog.value, ...access.access, app: loaded.app, warnings } };
}
