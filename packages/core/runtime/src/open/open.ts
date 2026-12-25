// Puts a prepared app and its database together, for `runApp` and for tests (RFC 33 rule 10).
import type { Asker, Principal } from "@unpublished/access";
import { type ActionReport, makeRunner, type Runner, type RunnerOptions } from "@unpublished/actions";
import type { AppServices, Fake, Page } from "@unpublished/contracts";
import { type AddMember, addMember } from "@unpublished/control-plane";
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
  keyOf,
  openDatabase,
  storedNames,
  type Table,
  tablesOf,
} from "@unpublished/database";
import { errorShower, type ShownError } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { type RunningServices, servicesOf } from "./app-services.ts";

export { type RunningServices, servicesOf } from "./app-services.ts";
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
  /** Stand-ins for services and singletons, in a test. */
  readonly fakes?: readonly Fake[];
  /** For the marks of pages. Without them, no page says where the next one begins. */
  readonly markKeys?: Parameters<typeof makeFinder>[0]["markKeys"];
}
/** Without `tokens`, nobody can make or stop a token: `action.unknown`. */
type PartOptions = Omit<OpenOptions, "database" | "fakes"> &
  Pick<RunnerOptions, "inOwnContext"> & {
    readonly tokens?: TokenStore;
    /** What `use` finds. Whoever runs routes too gives them the same. */
    readonly services?: AppServices;
  };
/** What runs on a database that is open already. Whoever opened it closes it. */
export interface AppParts {
  readonly runner: Runner;
  readonly data: ReturnType<typeof makeRecordStore>;
  readonly finder: Finder;
}
export interface OpenApp {
  /** Routes are not here: they run only at their address. */
  readonly runner: Pick<Runner, "runAction" | "dryRun">;
  /**
   * Gives the ID of the new member, for a test. A role that the app does not have is a `MemberError` that names it, and
   * then there is no member.
   */
  addMember(workspaceId: string, member: Pick<AddMember, "roles" | "name">): Promise<string>;
  /**
   * Answers a question of RFC 27 as an edge would. Which roles count for `asker` is worked out here, and nobody can say it.
   * A refusal is a `DataError`.
   */
  find(request: { readonly workspaceId: string; readonly asker: Asker; readonly question: unknown }): Promise<Page>;
  /** Lets every request that runs end, and then closes the database. A later request throws at once. */
  close(): Promise<void>;
}

/** Throws a `DatabaseError` when the database cannot be used. Then nothing stays open. */
export async function openApp(app: PreparedApp, options: OpenOptions): Promise<OpenApp> {
  const tables = tablesFor(app, options.database.engine);
  const database = await openDatabase({
    ...options.database,
    keyOf: keyOf(tables),
    ...(app.database?.max !== undefined && { max: app.database.max }),
  });
  try {
    const failed = (name: string, error: ShownError) => options.report({ action: `The singleton ${name}`, error });
    // Nobody asks over HTTP here, so there are no requests to be outside of.
    const services = servicesOf(app, { outsideRequests: (run) => run(), failed }, options.fakes);
    const parts = partsOn(database, app, tables, { ...options, services });
    return closing({ ...parts, services }, database, app.roles, options);
  } catch (error) {
    await database.close();
    throw error;
  }
}

export function tablesFor({ model, history }: PreparedApp, engine: Engine): readonly Table[] {
  const outcome = tablesOf(engine, model, storedNames(history));
  if (!outcome.ok) {
    throw unfit(outcome.problems);
  }
  return outcome.tables;
}

/** So an app that runs has one pool for its actions, its questions and its own rows. */
export function partsOn(
  database: Database,
  app: PreparedApp,
  tables: readonly Table[],
  options: PartOptions,
): AppParts {
  const { model, actions } = app;
  const { markKeys = [], now } = options;
  const data = makeRecordStore(database, { model, tables, access: app, catalog: actions.catalog, now });
  const finder = makeFinder({ model, tables, access: app, markKeys });
  return { runner: runnerOf(app, options, data), data, finder };
}

/** `prepareApp` finds the same, so this is for an app that it did not give, or for the other database. */
const unfit = (problems: readonly { readonly message: string; readonly fix: string }[]) =>
  new Error(["This app cannot open.", ...problems.map(({ message, fix }) => `${message} To fix it: ${fix}`)].join(" "));

function runnerOf(app: PreparedApp, options: PartOptions, data: AppParts["data"]): Runner {
  const { now, newIds, principalsOf, report, tokens, inOwnContext, services } = options;
  const show = errorShower(app.app);
  const made = makeRunner({
    ...{
      actions: app.actions,
      model: app.model,
      run: app.run,
      byRoute: app.byRoute,
      hooks: app.hooks,
      jobs: app.jobs,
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
function contextsOf({ plugins, contextOf }: PreparedApp["app"]): PreparedApp["app"]["contextOf"] {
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

/** A request asks the database several times, so the database has to stay open until the request ends. */
function closing(
  { runner, data, finder, services }: AppParts & { readonly services: RunningServices },
  database: Database,
  known: readonly string[],
  { now, newIds, principalsOf }: Omit<OpenOptions, "database">,
): OpenApp {
  const running = new Set<Promise<unknown>>();
  let closed: Promise<void> | undefined;
  async function run<T>(begin: () => Promise<T>): Promise<T> {
    if (closed !== undefined) {
      throw new Error("This app is closed, so it takes no more requests. Open it again.");
    }
    const request = begin();
    running.add(request);
    return request.finally(() => running.delete(request));
  }
  /** Also after a problem, or the database of a test would stay. */
  async function closeAll(): Promise<void> {
    await Promise.allSettled(running);
    const problems = await services.close(new AbortController().signal).finally(() => database.close());
    if (problems.length > 0) {
      throw new Error(problems.map(({ message }) => message).join("\n"));
    }
  }
  return Object.freeze<OpenApp>({
    runner: Object.freeze<OpenApp["runner"]>({
      runAction: (request) => run(() => runner.runAction(request)),
      dryRun: (request) => run(() => runner.dryRun(request)),
    }),
    // Whoever calls this chooses neither the ID nor the time: only the options of `openApp` do.
    addMember: (workspaceId, { roles, name }) =>
      run(() => {
        const newId = newIds?.(workspaceId);
        return addMember(database, workspaceId, {
          ...{ roles, known },
          ...(name !== undefined && { name }),
          ...(now && { now: now() }),
          ...(newId && { id: newId(), commit: newId() }),
        });
      }),
    find: ({ workspaceId, asker, question }) =>
      run(async () => {
        const at = (now?.() ?? new Date()).toISOString();
        const bearers = await data.at(workspaceId, (session) => principalsOf(session, asker));
        // A workspace has no setting for its zone yet.
        return finder.find(database, workspaceId, question, { asker, bearers, now: at, zone: "UTC" });
      }),
    close() {
      closed ??= closeAll();
      return closed;
    },
  });
}
