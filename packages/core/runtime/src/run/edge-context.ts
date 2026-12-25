// What the edges of a running app reach: only what whoever asks may do, in their own workspace (RFC 36 rules 22, 26 and
// 27, RFC 38 rules 5 and 8). The edge itself sees neither of the two.
import type { Asker } from "@unpublished/access";
import type { Described, Failure, Page } from "@unpublished/contracts";
import { WorkspaceError } from "@unpublished/control-plane";
import { DataError, roleStore } from "@unpublished/data";
import type { Edge, GivenContext, ServerOptions } from "@unpublished/http";
import { describedOf } from "../api/api.ts";
import { type AppParts, type AppReport, partsOn, tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { OpenedDatabase } from "./open.ts";
import { inOwnContext, nameRequest, perRequest } from "./request-context.ts";
import { databaseForRequest, type RequestDatabase } from "./request-database.ts";

type Ways = Pick<ServerOptions<Asker>, "edges" | "find" | "memberOf" | "contextOf">;
type At = Parameters<Ways["contextOf"]>[1];

/** Without a database an app has no workspace, so nobody gets as far as an edge. */
export function edgesOf(app: PreparedApp, open: OpenedDatabase | undefined, report: (entry: AppReport) => void): Ways {
  const reading = open && perRequest((signal) => databaseForRequest(open.database, signal));
  const edges = app.app.plugins.flatMap(({ key, answers, code }): Edge[] => {
    const { answer } = code;
    const answering: Edge["answer"] = async (ctx, request) => {
      nameRequest({ plugin: key }); // The log says whose code did not wait for something.
      const given = await answer?.call(code, ctx, request);
      // Others need the connection while this answer is sent. A body in pieces that still asks gets a new transaction.
      void reading?.().renew();
      return given;
    };
    return answers && answer ? [{ key, answers, answer: answering }] : [];
  });
  if (open === undefined || reading === undefined || app.database === undefined) {
    return {
      ...{ edges, find: async () => undefined, memberOf: async () => undefined },
      contextOf() {
        throw new TypeError("An app without a database has no workspace, so nobody can ask in it.");
      },
    };
  }
  const { database, workspaceId, markKeys, tokens } = open;
  const { principalsOf } = roleStore;
  const parts = partsOn(database, app, tablesFor(app, app.database.engine), {
    ...{ principalsOf, report, markKeys, tokens, inOwnContext },
  });
  // Once for each edge: it may keep what it makes of this.
  const described = new Map(
    app.app.plugins
      .filter(({ key }) => edges.some((edge) => edge.key === key))
      .map(({ key, name }) => [key, { name, described: describedFor(app, name) }]),
  );
  return {
    edges,
    // The app has one workspace, whatever a request calls it.
    find: async (by) => (by === "only" ? { id: workspaceId } : undefined),
    memberOf: (user, at) => reading().memberOf(user, at),
    contextOf(key, at) {
      const about = described.get(key);
      if (about === undefined) {
        throw new TypeError("This plugin answers no requests.");
      }
      return contextFor(app, { ...parts, reading: reading() }, { ...about, at });
    },
  };
}

/**
 * What everybody may read who may read the description. A secret among the settings only says that it is one. `name` is
 * that of the package. For the key of a plugin the app gives empty settings, and no error.
 */
function describedFor({ app, model, actions }: PreparedApp, name: string): Described {
  return { ...describedOf(model, actions), settings: JSON.parse(JSON.stringify(app.contextOf(name).settings)) };
}

function contextFor(
  { app, actions }: PreparedApp,
  { runner, finder, reading }: Pick<AppParts, "runner" | "finder"> & { readonly reading: RequestDatabase },
  { name, described, at }: { readonly name: string; readonly described: Described; readonly at: At },
): GivenContext {
  const { workspaceId, asker } = at;
  const own = app.contextOf(name);
  return {
    ...{ settings: own.settings, actions, described, failureOf },
    use: (capability) => own.use(capability),
    async run(action, input, repeatKey) {
      await reading.renew();
      try {
        return await runner.runAction({
          ...{ workspaceId, asker, cause: "request", action, input },
          ...(repeatKey === undefined ? {} : { key: repeatKey }),
        });
      } finally {
        await reading.renew();
      }
    },
    async find(question): Promise<Page> {
      // A workspace has no setting for its zone yet.
      const asking = { asker, bearers: reading.bearersOf(asker), now: new Date().toISOString(), zone: "UTC" };
      return finder.find(reading.database, workspaceId, question, asking);
    },
  };
}

export function failureOf(error: unknown): Failure | undefined {
  if (error instanceof WorkspaceError) {
    return { code: error.code, message: error.message };
  }
  if (!(error instanceof DataError)) {
    return undefined;
  }
  const { code, message, fields } = error;
  return { code, message, ...(fields.length > 0 ? { fields } : {}) };
}
