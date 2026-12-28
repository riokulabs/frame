// Turns the folder of an app into everything that a running app needs (RFC 20). It asks no database.

import { resolve } from "node:path";
import type { Access, AccessProblem, AccessRead, WorkedOutField } from "@unpublished/access";
import type { CodeRounds } from "@unpublished/actions";
import type { EntryProblem, Fake, FoundSecret, LoadedApp, LoadProblem } from "@unpublished/contracts";
import type { History } from "@unpublished/database";
import {
  type Environment,
  isSecretReference,
  type LoadOptions,
  loadApp,
  type PreparedEntries,
} from "@unpublished/kernel";
import { routeKind, secretNamedBy } from "@unpublished/routes";
import { accessOf, rolesIn, wrongSignUpRole } from "./access.ts";
import { type Catalog, catalogOf } from "./catalog.ts";
import { codeRoundsIn } from "./code-rounds.ts";
import { type AppDatabase, databaseOf, historyOf, requiredFor } from "./database-options.ts";
import { type EntriesResult, entriesOf, kindsOfApp, routesIn, singletonsIn, withDerived } from "./entries.ts";
import { readOwnCode } from "./own-code.ts";
import { heldToRights } from "./plugin-follows.ts";
import { secretsOfPlugins } from "./plugin-secrets.ts";
import type { AppProblem, Prepared, Step } from "./prepared.ts";
import { type AppModel, configOf, modelOf, similarOf } from "./read-model.ts";

export type { AppJob } from "./catalog.ts";
export { type AppDatabase, addressOf } from "./database-options.ts";
export { contractApp, expandApp } from "./expand-app.ts";
export { lockChecked } from "./lock.ts";
export type { AppProblem, Prepared, Step, TypesProblem } from "./prepared.ts";
export { type AppModel, readModel } from "./read-model.ts";

import { readWritten, type WrittenInCode } from "./written-texts.ts";

export interface PreparedApp extends Omit<AppModel, "warnings">, Catalog, Access {
  readonly app: LoadedApp;
  readonly history: History;
  /** The names of the roles in `access/`. `core.owner` is a role of every app and does not stand here, nor does `test.all`. */
  readonly roles: readonly string[];
  /** What the code of the app brings through the registry, such as its routes. */
  readonly entries: PreparedEntries;
  /** How its services and its routes that only read round. */
  readonly rounds: readonly CodeRounds[];
  /** Those of the singletons by their references, and those of signed routes by `secretKey`. */
  readonly secrets: ReadonlyMap<string, FoundSecret>;
  /** What stands in the code of the app. Without it, nothing that this code writes to the log would have its text. */
  readonly written: WrittenInCode;
  /** What `openDatabase` takes. Absent for an app without a collection, and for one that is checked without an address. */
  readonly database?: AppDatabase;
  /** The steps that compared nothing, because the app is only checked and has nothing for them yet. */
  readonly notChecked: readonly Step[];
  /**
   * Each secret that nobody looked for, by its place, such as `settings["core"]["databaseMigrationPassword"]`. Whether it
   * is there is not known.
   */
  readonly notFollowed: readonly string[];
  /** What the entries say about themselves, such as which routes are open to anybody. Whoever starts the app names it. */
  readonly notes: readonly EntryProblem[];
  /** Those of the model, then those of the access rules, then `notes`. */
  readonly warnings: readonly (AppModel["warnings"][number] | AccessProblem | EntryProblem)[];
}

export interface PrepareOptions {
  /** Adds the role `test.all`. Only `testing` gives this, for an app that a test runs (RFC 33 rule 14). */
  readonly testRole?: true;
  /**
   * The folder whose `migrations/` count, in place of those of the app. Only `testing` gives this, for an app that has none
   * (RFC 33 rule 8), and never for a start.
   */
  readonly migrationsIn?: string;
  /** With `false`, nothing from outside the app is read, and nothing is missing. For a check, never for a start. */
  readonly outside?: boolean;
  /** The database is opened with the account for migrations, if there is one. Never for an app that starts. */
  readonly forMigrations?: boolean;
  /** Only `testing` gives them. Nobody asks for the secrets of a singleton that a test replaces. */
  readonly fakes?: readonly Fake[];
  /**
   * Only `testing` gives this: the secret of a signed route of the app, by its reference. Nobody asks for the real one then.
   */
  readonly routeSecret?: (reference: string) => string;
  /**
   * What the code of a planned migration works out. Then the warnings name whoever would see more by it. The migrations are not looked at,
   * because this one is not finished yet. Never for a start.
   */
  readonly workedOut?: readonly WorkedOutField[] | undefined;
  /** Called before each step that runs, and once more after it, with its problems (RFC 26 rule 24). */
  readonly onStep?: (step: Step, problems?: readonly AppProblem[]) => void;
  /** Called before each plugin and each file of the app is loaded (RFC 26 rule 23). */
  readonly onLoad?: NonNullable<LoadOptions["onLoad"]>;
}

/**
 * Gives the app, or every problem of each step that could run. It writes nothing.
 *
 * With a problem, end the process: code that was loaded may still be running.
 */
export async function prepareApp(
  appFolder: string,
  environment?: Environment,
  prepareOptions: PrepareOptions = {},
): Promise<Prepared<PreparedApp>> {
  const {
    testRole,
    migrationsIn,
    outside = true,
    forMigrations = false,
    fakes = [],
    onStep,
    onLoad,
    workedOut,
  } = prepareOptions;
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const withMigrations = migrationsIn === undefined ? folder : resolve(migrationsIn);
  const ran = stepsFor(onStep);
  const read = await ran("app", () => configOf(folder));
  if (!read.ok) {
    const notRun: Step[] = ["schema", "migrations", "plugins", "code", "tables", "actions", "access"];
    return { ok: false, problems: read.problems, notRun };
  }
  const model = await ran("schema", () => modelOf(folder, read.app, read.warnings));
  const past = model.ok
    ? await ran("migrations", () =>
        workedOut === undefined ? historyOf(withMigrations, model.value, outside) : noHistory,
      )
    : undefined;
  const required = model.ok ? requiredFor(model.value.model) : [];
  let mode: LoadedApp["mode"] | undefined;
  const onMode = (found: LoadedApp["mode"]) => {
    mode = found;
  };
  const options = { read: read.app, required, outside, forMigrations, onMode, ...(onLoad && { onLoad }) };
  const loaded = await ran("plugins", () => loadApp(folder, environment, options));
  const own = await ran("code", async () => {
    const read = await readOwnCode(folder, kindsOfApp, onLoad);
    return read.ok ? { ...read, code: { ...read.code, entries: withDerived(read.code.entries) } } : read;
  });
  const stored =
    model.ok && past?.ok && loaded.ok
      ? await ran("tables", () => databaseOf(loaded.app, model.value.model, past.history, forMigrations))
      : undefined;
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
      ...(mode && { mode }),
    };
  };
  if (!model.ok || !loaded.ok || !own.ok) {
    return failed([model, past, loaded, own, stored], "actions", "access");
  }
  const catalog = await ran("actions", () => catalogOf(model.value.model, own.code, read.app, loaded.app));
  const named = secretsNamedIn(own.code.entries, fakes);
  const made = madeSecrets(own.code.entries, prepareOptions.routeSecret);
  const secrets = new Map([
    ...(await loaded.follow(named.map(({ reference }) => reference).filter((reference) => !made.has(reference)))),
    ...made,
    ...secretsOfPlugins(read.app, loaded.app, outside),
  ]);
  const actions = catalog.ok ? catalog.value.actions.catalog : catalog.withEveryYes;
  const access =
    actions &&
    (await ran("access", () => {
      const rules = accessOf({
        ...{ model: model.value.model, catalog: actions, own: own.code.entries, testRole, workedOut },
        ...{ plugins: read.app.plugins, mayUse: read.app.config.mayUse, holdsSecret: loaded.app.holdsSecret },
        areSecretsRead: outside,
      });
      const mode = outside ? loaded.app.mode.mode : "not known";
      const ruleOf = rules.ok ? rules.access.ruleOf : undefined;
      return withEntries(
        rules,
        entriesOf({
          ...{ model: model.value.model, own: own.code, app: loaded.app, mode, ruleOf, secrets },
          catalog: catalog.ok ? catalog.value : undefined,
          schemaFiles: model.value.schemaFiles,
        }),
        wrongSignUpRole(loaded.app.core, rolesIn(own.code.entries)),
      );
    }));
  const following =
    access?.ok && catalog.ok
      ? heldToRights({ model: model.value.model, catalog: catalog.value, access: access.access })
      : undefined;
  if (!model.ok || !past?.ok || !stored?.ok || !catalog.ok || access?.ok !== true || !following?.ok) {
    return failed(
      [model, past, stored, catalog, access, following],
      ...(access === undefined ? ["access" as const] : []),
    );
  }
  const { history, isCompared } = past;
  const { database } = stored;
  const value = {
    ...{ ...model.value, ...catalog.value, ...access.access, app: loaded.app, history },
    follows: following.follows,
    ...{ entries: access.entries, notes: access.notes, secrets },
    roles: rolesIn(own.code.entries),
    written: await readWritten(folder),
    rounds: codeRoundsIn(access.entries.of(routeKind).routes, [
      ...own.code.entries,
      ...loaded.app.plugins.flatMap(({ entries }) => entries),
    ]),
    ...(database === undefined ? {} : { database }),
    notFollowed: [
      ...loaded.notFollowed,
      ...named.filter(({ reference }) => !secrets.has(reference)).map(({ place }) => place),
    ],
    notChecked: isCompared ? [] : ["migrations" as const],
    warnings: [...model.value.warnings, ...access.warnings, ...access.notes],
  };
  return { ok: true, value };
}

const noHistory = { ok: true, history: { finished: [] }, isCompared: false } as const;

/** Those that a test gives to the signed routes of the app. */
function madeSecrets(
  entries: PreparedEntries["entries"],
  make: PrepareOptions["routeSecret"],
): ReadonlyMap<string, FoundSecret> {
  const references = make === undefined ? [] : routesIn(entries).map(({ definition }) => secretNamedBy(definition));
  return new Map(
    references.filter(isSecretReference).map((reference) => {
      const text = make?.(reference) ?? "";
      return [reference, { ok: true, secret: { reveal: () => text } }];
    }),
  );
}

/** One that is no reference is a problem of its entry, and nobody looks for it. */
function secretsNamedIn(entries: PreparedEntries["entries"], fakes: readonly Fake[]) {
  const faked = new Set(fakes.map((fake) => ("singleton" in fake ? fake.singleton : undefined)));
  const ofRoutes = routesIn(entries).flatMap(({ name, definition }) => {
    const reference = secretNamedBy(definition);
    return reference !== undefined && isSecretReference(reference)
      ? [{ reference, place: `route ${name}: from.secret` }]
      : [];
  });
  const ofSingletons = singletonsIn(entries)
    .filter(({ definition }) => !faked.has(definition))
    .flatMap(({ name, definition: { secrets } }) =>
      Object.entries(typeof secrets === "object" ? (secrets ?? {}) : {}).flatMap(([secret, reference]) =>
        isSecretReference(reference) ? [{ reference, place: `singleton ${name}: secrets.${secret}` }] : [],
      ),
    );
  return [...ofRoutes, ...ofSingletons];
}

/** Who may call an entry is part of who may do what, so both belong to one step. All their problems come together. */
function withEntries(rules: AccessRead, entries: EntriesResult, settings: readonly LoadProblem[]) {
  if (rules.ok && entries.ok && settings.length === 0) {
    const warnings = [...rules.warnings, ...entries.unused];
    return { ...rules, warnings, entries: entries.entries, notes: entries.notes };
  }
  return {
    ok: false as const,
    problems: [...[rules, entries].flatMap((one) => (one.ok ? [] : one.problems)), ...settings],
  };
}

type Ended = { readonly ok: true } | { readonly ok: false; readonly problems: readonly AppProblem[] } | undefined;

const stepsFor =
  (onStep: PrepareOptions["onStep"]) =>
  async <T extends NonNullable<Ended>>(step: Step, work: () => T | Promise<T>): Promise<T> => {
    onStep?.(step);
    const ended = await work();
    onStep?.(step, problemsIn(ended));
    return ended;
  };

const problemsIn = (step: Ended): readonly AppProblem[] => (step === undefined || step.ok ? [] : step.problems);
