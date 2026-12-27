// What runs on the database of an app: its actions, its questions and its records.
import type { Asker, Principal } from "@unpublished/access";
import { type ActionReport, makeRunner, type Runner, type RunnerOptions } from "@unpublished/actions";
import { type AppServices, type Fake, secondsOf } from "@unpublished/contracts";
import {
  type At,
  changeRoleWith,
  type Finder,
  makeFinder,
  makeRecordStore,
  stopTokenWith,
  type TokenStore,
} from "@unpublished/data";
import {
  type Database,
  type DatabaseOptions,
  type Engine,
  storedCollections,
  storedNames,
  type Table,
  tablesOf,
} from "@unpublished/database";
import { type AppEntry, errorShower, namesInModel, type ShownError } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";

export { type RunningServices, type ServicesOptions, servicesOf } from "./app-services.ts";
export { knownToApp, type LoggingApp } from "./known-to-app.ts";
export type { CloseProblem } from "./singletons.ts";

/** `error` has the code and the places of what was thrown, and never its text (RFC 30 rule 11). */
export interface AppReport extends Omit<ActionReport, "error"> {
  readonly error: ShownError;
}
export interface OpenOptions {
  readonly database: Omit<DatabaseOptions, "keyOf" | "max">;
  readonly now?: () => Date;
  /** Called once for each request, and for each member that is added. What it gives makes every ID of this request. */
  readonly newIds?: (workspaceId: string) => () => string;
  /** Whoever asks, with the roles that they have now. */
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>;
  readonly report: (entry: AppReport) => void;
  /** For the test of an app: each line that its code writes to the log, as production has it. */
  readonly logged?: (entry: AppEntry) => void;
  /** Stand-ins for services and singletons, in a test. */
  readonly fakes?: readonly Fake[];
  /** For the marks of pages. Without them, no page says where the next one begins. */
  readonly markKeys?: Parameters<typeof makeFinder>[0]["markKeys"];
  /** For the test of an app: a member who calls an address has always just signed in. Absent: nobody has. */
  readonly membersJustSignedIn?: boolean;
}
/** Without `tokens`, nobody can make or stop a token: `action.unknown`. */
export type PartOptions = Omit<OpenOptions, "database" | "fakes" | "logged"> &
  Pick<RunnerOptions, "inOwnContext" | "requestNumber" | "asksData" | "onJobDue"> & {
    readonly tokens?: TokenStore;
    /** What `use` finds. Whoever runs routes too gives them the same. */
    readonly services?: AppServices;
    /** By which clock jobs are due, in the test of an app. Absent: by that of the database, as in every running app. */
    readonly jobsNow?: () => Date;
    /** Without it, a record that was deleted with other fields cannot be restored. */
    readonly past?: Past;
    /** How long the history is shown. */
    readonly keptFor?: KeptFor;
  };
/** What runs on a database that is open already. Whoever opened it closes it. */
export interface AppParts {
  readonly runner: Runner;
  readonly data: ReturnType<typeof makeRecordStore>;
  readonly finder: Finder;
}
export function tablesFor({ model, history }: PreparedApp, engine: Engine): readonly Table[] {
  const outcome = tablesOf(engine, model, storedNames(history));
  if (!outcome.ok) {
    throw unfit(outcome.problems);
  }
  return outcome.tables;
}

type StoreOptions = Parameters<typeof makeRecordStore>[1];
type Past = StoreOptions["past"];
type KeptFor = NonNullable<StoreOptions["keptFor"]>;

/** By the settings `core.keepHistory` and `core.keepValues`. */
function keptForIn({ app: { core } }: Pick<PreparedApp, "app">): KeptFor {
  const msOf = (name: string) => (secondsOf(core.get<string>(name)) ?? 0) * 1000;
  return { entriesMs: msOf("keepHistory"), valuesMs: msOf("keepValues") };
}

/** The same in whole days, for the database. */
export function keptDaysIn(app: Pick<PreparedApp, "app">): { readonly entries: number; readonly values: number } {
  const dayMs = 24 * 60 * 60 * 1000;
  const { entriesMs, valuesMs } = keptForIn(app);
  return { entries: entriesMs / dayMs, values: valuesMs / dayMs };
}

/** What restoring needs to know of the fields that a record had when it was deleted. */
function pastFor(app: PreparedApp, engine: Engine): Past {
  const { model, history } = app;
  const { hidden = [], hiddenFields = [] } = history.finished.at(-1)?.migration ?? {};
  const collections = storedCollections({ model, hidden, hiddenFields });
  return { finished: history.finished, tables: tablesFor({ ...app, model: { ...model, collections } }, engine) };
}

/** What everything that reads or writes records has to know of their past. Together, so that nobody forgets one of the two. */
export const pastOf = (
  app: PreparedApp,
  engine: Engine,
): Required<Pick<PartOptions, "keptFor">> & { readonly past: Past } => ({
  past: pastFor(app, engine),
  keptFor: keptForIn(app),
});

/** So an app that runs has one pool for its actions, its questions and its own rows. */
export function partsOn(
  database: Database,
  app: PreparedApp,
  tables: readonly Table[],
  options: PartOptions,
): AppParts {
  const { model, actions } = app;
  const { markKeys = [], now, jobsNow, past, keptFor } = options;
  const places = { model, tables, access: app, catalog: actions.catalog, past, keptFor };
  const data = makeRecordStore(database, { ...places, now, jobsNow, markKeys });
  const finder = makeFinder({ model, tables, access: app, markKeys });
  return { runner: runnerOf(app, options, data), data, finder };
}

/** `prepareApp` finds the same, so this is for an app that it did not give, or for the other database. */
const unfit = (problems: readonly { readonly message: string; readonly fix: string }[]) =>
  new Error(["This app cannot open.", ...problems.map(({ message, fix }) => `${message} To fix it: ${fix}`)].join(" "));

function runnerOf(app: PreparedApp, options: PartOptions, data: AppParts["data"]): Runner {
  const { now, newIds, principalsOf, report, tokens, inOwnContext, requestNumber, asksData, onJobDue, services } =
    options;
  const show = errorShower({ ...app.app, names: namesInModel(app.model) });
  const made = makeRunner({
    ...{
      actions: app.actions,
      model: app.model,
      run: app.run,
      byRoute: app.byRoute,
      hooks: app.hooks,
      rounds: app.rounds,
      jobs: app.jobs,
      follows: app.follows,
      ...(services && { services }),
      access: app,
      data,
      principalsOf,
    },
    plugins: app.app.plugins.map(({ key }) => key),
    contextOf: contextsOf(app.app),
    roles: { change: changeRoleWith(app.missingFor), isKnown: (role) => app.missingFor([], role) !== undefined },
    report: (entry) => report({ ...entry, error: show(entry.error) }),
    ...(tokens && { tokens: { create: tokens.create, keyBefore: tokens.keyBefore, stop: stopTokenWith(app) } }),
    ...(now && { now }),
    ...(newIds && { newIds }),
    ...(inOwnContext && { inOwnContext }),
    ...(requestNumber && { requestNumber }),
    ...(asksData && { asksData }),
    ...(onJobDue && { onJobDue }),
  });
  if (!made.ok) {
    throw unfit(made.problems); // Also for a hook that the framework cannot run yet: it may be there to refuse something.
  }
  return made.runner;
}

/**
 * By the owner of an action or a hook: "app", or the key of a plugin. The app knows a plugin by its package instead. Its
 * own code has no settings, so it goes by a name that no package can have, and so do the actions of the framework: "core".
 */
export function contextsOf({ plugins, contextOf }: PreparedApp["app"]): PreparedApp["app"]["contextOf"] {
  const names = new Map([
    ["app", "the app"],
    ["core", "the app"],
    ...plugins.map(({ key, name }) => [key, name] as const),
  ]);
  return (owner) => {
    const name = names.get(owner);
    if (name === undefined) {
      throw new TypeError(`This app has no plugin with the key ${JSON.stringify(owner)}.`);
    }
    return contextOf(name);
  };
}
