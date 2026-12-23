// Turns the folder of an app into everything that a running app needs (RFC 20). It asks no database.
import { resolve } from "node:path";
import type { Access, AccessProblem } from "@unpublished/access";
import type { LoadedApp } from "@unpublished/contracts";
import type { History } from "@unpublished/database";
import { type Environment, loadApp } from "@unpublished/kernel";
import { accessOf } from "./access.ts";
import { type Catalog, catalogOf } from "./catalog.ts";
import { type AppDatabase, databaseOf, historyOf, requiredFor } from "./database-options.ts";
import { readOwnCode } from "./own-code.ts";
import type { AppProblem, Prepared, Step } from "./prepared.ts";
import { type AppModel, configOf, modelOf, similarOf } from "./read-model.ts";

export type { AppDatabase } from "./database-options.ts";
export type { AppProblem, Prepared, Step, TypesProblem } from "./prepared.ts";
export { type AppModel, readModel } from "./read-model.ts";

export interface PreparedApp extends Omit<AppModel, "warnings">, Catalog, Access {
  readonly app: LoadedApp;
  readonly history: History;
  /** What `openDatabase` takes. Absent for an app without a collection, and for one that is checked without an address. */
  readonly database?: AppDatabase;
  /** The steps that compared nothing, because the app is only checked and has nothing for them yet. */
  readonly notChecked: readonly Step[];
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
    const notRun: Step[] = ["schema", "migrations", "plugins", "code", "tables", "actions", "access"];
    return { ok: false, problems: read.problems, notRun };
  }
  const model = await modelOf(folder, read.app, read.warnings);
  const past = model.ok ? await historyOf(folder, model.value, outside) : undefined;
  const required = model.ok ? requiredFor(model.value.model) : [];
  const loaded = await loadApp(folder, environment, { read: read.app, required, outside });
  const own = await readOwnCode(folder);
  const stored =
    model.ok && past?.ok && loaded.ok ? databaseOf(loaded.app.core, model.value.model, past.history) : undefined;
  const failed = (steps: readonly Ended[], ...notRun: Step[]) => {
    const missed: Step[] = [
      ...(past === undefined ? ["migrations" as const] : []),
      ...(stored ? [] : ["tables" as const]),
    ];
    return {
      ok: false as const,
      problems: steps.flatMap(problemsIn),
      notRun: [...missed, ...notRun],
      ...similarOf(read),
    };
  };
  if (!model.ok || !loaded.ok || !own.ok) {
    return failed([model, past, loaded, own, stored], "actions", "access");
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
  if (!past?.ok || !stored?.ok || !catalog.ok || access?.ok !== true) {
    return failed([past, stored, catalog, access], ...(access === undefined ? ["access" as const] : []));
  }
  const { history, isCompared } = past;
  const { database } = stored;
  const value = {
    ...{ ...model.value, ...catalog.value, ...access.access, app: loaded.app, history },
    ...(database === undefined ? {} : { database }),
    notChecked: isCompared ? [] : ["migrations" as const],
    warnings: [...model.value.warnings, ...access.warnings],
  };
  return { ok: true, value };
}

type Ended = { readonly ok: true } | { readonly ok: false; readonly problems: readonly AppProblem[] } | undefined;

const problemsIn = (step: Ended): readonly AppProblem[] => (step === undefined || step.ok ? [] : step.problems);
