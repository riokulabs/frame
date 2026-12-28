// What the edges of a running app reach: only what whoever asks may do, in their own workspace (RFC 36 rules 22, 26 and
// 27, RFC 38 rules 5 and 8). The edge itself sees neither of the two.
import type { Asker } from "@unpublished/access";
import type { Runner } from "@unpublished/actions";
import type { AppServices, Described, Failure, FoundRecord, HistoryPage, Page } from "@unpublished/contracts";
import { WorkspaceError } from "@unpublished/control-plane";
import { DataError, makeRecordStore, roleStore } from "@unpublished/data";
import { DatabaseError, newIdAt, timeOfNow } from "@unpublished/database";
import type { Edge, GivenContext, ServerOptions } from "@unpublished/http";
import { describedFor, forEdges } from "../api/api.ts";
import {
  type AppParts,
  type AppReport,
  type OpenOptions,
  type PartOptions,
  partsOn,
  pastOf,
  tablesFor,
} from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { loggedCaller } from "./logged-caller.ts";
import type { AppNumbers } from "./numbers.ts";
import type { AppClock, ServedDatabase } from "./open.ts";
import { reached } from "./reached.ts";
import { inOwnContext, nameCaller, nameRequest, perRequest, requestNumber } from "./request-context.ts";
import { databaseForRequest, type RequestDatabase } from "./request-database.ts";
import { duringRequest, type RunsOn } from "./request-place.ts";
import type { AppTraces } from "./traces.ts";

type Ways = Pick<ServerOptions<Asker>, "edges" | "find" | "memberOf" | "contextOf">;
export interface Edges {
  readonly ways: Ways;
  /** Absent without a database. Routes change records through the same one. */
  readonly runner?: Runner;
  /** What the request reads, with its one connection. Absent without a database. */
  readonly reading?: () => ReadingRequest;
}
type At = Parameters<Ways["contextOf"]>[1];
export interface ReadingRequest extends RequestDatabase {
  readonly store: ReturnType<typeof makeRecordStore>;
}

const asksData = (): void => timeOfNow()?.asks();

/** The log says whose code did not wait for something. */
const named =
  (plugin: string, answer: Edge["answer"], runsOn: (whose: RunsOn) => void): Edge["answer"] =>
  (ctx, request) => {
    nameRequest({ plugin });
    return duringRequest(
      () => answer(ctx, request),
      () => runsOn({ plugin }),
    );
  };

/** Without a database an app has no workspace, so nobody gets as far as an edge. */
export function edgesOf(
  app: PreparedApp,
  open: ServedDatabase | undefined,
  services: AppServices,
  report: (entry: AppReport) => void,
  runsOn: (whose: RunsOn) => void,
  {
    newIds,
    numbers,
    traces,
    ...ofJobs
  }: {
    readonly newIds?: OpenOptions["newIds"] | undefined;
    readonly numbers?: AppNumbers | undefined;
    readonly traces?: AppTraces | undefined;
  } & Pick<PartOptions, "onJobDue" | "jobsNow"> = {},
): Edges {
  const edges = app.app.plugins.flatMap(({ key, answers, code }): Edge[] => {
    const { answer } = code;
    return answers && answer
      ? [{ key, answers, answer: named(key, (ctx, request) => answer.call(code, ctx, request), runsOn) }]
      : [];
  });
  if (open === undefined || app.database === undefined) {
    const ways: Ways = {
      ...{ edges, find: async () => undefined, memberOf: async () => undefined },
      contextOf() {
        throw new TypeError("An app without a database has no workspace, so nobody can ask in it.");
      },
    };
    return { ways };
  }
  const { database, find, markKeys, tokens, clock } = open;
  const now = () => clock.now();
  const { principalsOf } = roleStore;
  const tables = tablesFor(app, app.database.engine);
  const past = pastOf(app, app.database.engine);
  const { runner, ...others } = partsOn(database, app, tables, {
    ...{ principalsOf, report, markKeys, tokens, inOwnContext, requestNumber, asksData, services, now, ...past },
    newIds: newIds ?? (() => () => newIdAt(now())),
    ...ofJobs,
  });
  const parts = { ...others, runner: watched(watched(runner, numbers), traces) };
  const ofRecords = {
    model: app.model,
    tables,
    access: app,
    catalog: app.actions.catalog,
    now,
    markKeys,
    ...past,
  };
  const reading = perRequest((signal) => {
    const request = databaseForRequest(database, signal);
    return { ...request, store: makeRecordStore(request.database, ofRecords) };
  });
  // Once for each edge: it may keep what it makes of this.
  const described = new Map(
    app.app.plugins
      .filter(({ key }) => edges.some((edge) => edge.key === key))
      .map(({ key, name }) => [key, { name, described: describedFor(app, name) }]),
  );
  const ways: Ways = {
    edges,
    find,
    memberOf: (user, at) => reading().memberOf(user, at),
    contextOf(key, at) {
      const about = described.get(key);
      if (about === undefined) {
        throw new TypeError("This plugin answers no requests.");
      }
      nameCaller(at.workspaceId, loggedCaller(at.asker));
      return contextFor(app, { ...parts, clock, reading: reading() }, { ...about, at });
    },
  };
  return { ways, runner: parts.runner, reading };
}

/** `by` hears of each action, also of that of a route or a job. */
const watched = (runner: Runner, by: Pick<AppNumbers, "action"> | undefined): Runner =>
  by === undefined
    ? runner
    : {
        ...runner,
        runAction: (request, before) => by.action(request.action, () => runner.runAction(request, before)),
        runRoute: (request, run, before) => by.action(request.action, () => runner.runRoute(request, run, before)),
      };

function contextFor(
  { app, actions, byRoute }: PreparedApp,
  {
    runner,
    finder,
    clock,
    reading,
  }: Pick<AppParts, "runner" | "finder"> & {
    readonly clock: AppClock;
    readonly reading: ReadingRequest;
  },
  { name, described, at }: { readonly name: string; readonly described: Described; readonly at: At },
): GivenContext {
  const { workspaceId, asker, proven = false } = at;
  const own = app.contextOf(name);
  const find = async (question: unknown, more: { readonly several?: "ids" } = {}): Promise<Page> => {
    asksData();
    await clock.ready();
    // A workspace has no setting for its zone yet.
    const who = { asker, bearers: reading.bearersOf(asker), guess: reading.guessFor(workspaceId, asker) };
    const asking = { ...who, now: clock.now().toISOString(), zone: "UTC", ...more };
    return finder.find(reading.database, workspaceId, question, asking);
  };
  return {
    ...{ settings: own.settings, actions: forEdges({ actions, byRoute }), described, failureOf },
    use: (capability) => own.use(capability),
    async run(action, input, repeatKey) {
      const request = { workspaceId, asker, proven, cause: "request", action, input } as const;
      // The clock can jump while the body arrives. Without an answer, the action itself says that nothing was saved.
      await clock.ready()?.catch(() => {});
      try {
        return await runner.runAction(
          { ...request, ...(repeatKey !== undefined && { key: repeatKey }) },
          reading.beforehand(reading.store, at),
        );
      } finally {
        // The next question sees what was saved.
        await reading.renew();
      }
    },
    find: (question) => find(question),
    async get(collection, id, options): Promise<FoundRecord | undefined> {
      const where = { field: "id", op: "eq", value: id };
      return (await find({ ...options, from: collection, where, limit: 1 }, { several: "ids" })).records[0];
    },
    async history(collection, id, options): Promise<HistoryPage> {
      asksData();
      await clock.ready();
      const read = reading.store.read(workspaceId, reading.bearersOf(asker), asker);
      return reached(read(collection).history(id, options));
    },
  };
}

export function failureOf(error: unknown): Failure | undefined {
  if (error instanceof WorkspaceError) {
    return { code: error.code, message: error.message };
  }
  // The clock of the computer jumped, and the database has not said yet what time it is.
  if (error instanceof DatabaseError && error.code === "database.busy") {
    return { code: "system.busy", message: "Too much is going on at once. Try again." };
  }
  if (!(error instanceof DataError)) {
    return undefined;
  }
  const { code, message, fields } = error;
  return { code, message, ...(fields.length > 0 ? { fields } : {}) };
}
