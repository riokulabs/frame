// What the edges of a running app reach: only what whoever asks may do, in their own workspace (RFC 36 rules 22, 26 and
// 27, RFC 38 rules 5 and 8). The edge itself sees neither of the two.
import type { Asker } from "@unpublished/access";
import type { Runner } from "@unpublished/actions";
import type { AppServices, Described, Failure, Page } from "@unpublished/contracts";
import { WorkspaceError } from "@unpublished/control-plane";
import { DataError, makeRecordStore, roleStore } from "@unpublished/data";
import { type DatabaseClock, DatabaseError, newIdAt } from "@unpublished/database";
import type { Edge, GivenContext, ServerOptions } from "@unpublished/http";
import { describedOf } from "../api/api.ts";
import { type AppParts, type AppReport, partsOn, tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { OpenedDatabase } from "./open.ts";
import { inOwnContext, nameRequest, perRequest } from "./request-context.ts";
import { databaseForRequest, type RequestDatabase } from "./request-database.ts";
import { duringRequest, type RunsOn } from "./request-place.ts";

type Ways = Pick<ServerOptions<Asker>, "edges" | "find" | "memberOf" | "contextOf">;
export interface Edges {
  readonly ways: Ways;
  /** Absent without a database. Routes change records through the same one. */
  readonly runner?: Runner;
}
type At = Parameters<Ways["contextOf"]>[1];
interface ReadingRequest extends RequestDatabase {
  readonly store: ReturnType<typeof makeRecordStore>;
}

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
  open: OpenedDatabase | undefined,
  services: AppServices,
  report: (entry: AppReport) => void,
  runsOn: (whose: RunsOn) => void,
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
  const { database, workspaceId, markKeys, tokens, clock } = open;
  const now = () => clock.now();
  const { principalsOf } = roleStore;
  const tables = tablesFor(app, app.database.engine);
  const parts = partsOn(database, app, tables, {
    ...{ principalsOf, report, markKeys, tokens, inOwnContext, services, now },
    newIds: () => () => newIdAt(now()),
  });
  const ofRecords = { model: app.model, tables, access: app, catalog: app.actions.catalog, now };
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
    // The app has one workspace, whatever a request calls it.
    find: async (by) => (by === "only" ? { id: workspaceId } : undefined),
    memberOf: (user, at) => reading().memberOf(user, at),
    contextOf(key, at) {
      const about = described.get(key);
      if (about === undefined) {
        throw new TypeError("This plugin answers no requests.");
      }
      return contextFor(app, { ...parts, clock, reading: reading() }, { ...about, at });
    },
  };
  return { ways, runner: parts.runner };
}

/** That of a route runs at its address alone, so no edge hears of it. */
const forEdges = ({ actions, byRoute }: Pick<PreparedApp, "actions" | "byRoute">): PreparedApp["actions"] => ({
  ...actions,
  catalog: actions.catalog.filter(({ name }) => !byRoute.has(name)),
});

/**
 * What everybody may read who may read the description. A secret among the settings only says that it is one. `name` is
 * that of the package. For the key of a plugin the app gives empty settings, and no error.
 */
function describedFor({ app, model, actions, byRoute }: PreparedApp, name: string): Described {
  return {
    ...describedOf(model, forEdges({ actions, byRoute })),
    settings: JSON.parse(JSON.stringify(app.contextOf(name).settings)),
  };
}

function contextFor(
  { app, actions, byRoute }: PreparedApp,
  {
    runner,
    finder,
    clock,
    reading,
  }: Pick<AppParts, "runner" | "finder"> & {
    readonly clock: DatabaseClock;
    readonly reading: ReadingRequest;
  },
  { name, described, at }: { readonly name: string; readonly described: Described; readonly at: At },
): GivenContext {
  const { workspaceId, asker } = at;
  const own = app.contextOf(name);
  return {
    ...{ settings: own.settings, actions: forEdges({ actions, byRoute }), described, failureOf },
    use: (capability) => own.use(capability),
    async run(action, input, repeatKey) {
      const request = { workspaceId, asker, cause: "request", action, input } as const;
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
    async find(question): Promise<Page> {
      await clock.ready();
      // A workspace has no setting for its zone yet.
      const asking = { asker, bearers: reading.bearersOf(asker), now: clock.now().toISOString(), zone: "UTC" };
      return finder.find(reading.database, workspaceId, question, asking);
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
