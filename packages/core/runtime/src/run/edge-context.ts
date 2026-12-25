// What the edges of a running app reach: only what whoever asks may do, in their own workspace (RFC 36 rules 22, 26 and
// 27, RFC 38 rules 5 and 8). The edge itself sees neither of the two.
import type { Asker } from "@unpublished/access";
import type { Runner } from "@unpublished/actions";
import type { Described, Failure, Page } from "@unpublished/contracts";
import { WorkspaceError } from "@unpublished/control-plane";
import { DataError, roleStore } from "@unpublished/data";
import { DatabaseError } from "@unpublished/database";
import type { Edge, GivenContext, ServerOptions } from "@unpublished/http";
import { describedOf } from "../api/api.ts";
import { type AppParts, type AppReport, partsOn, tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { OpenedDatabase } from "./open.ts";
import { inOwnContext, nameRequest } from "./request-context.ts";

type Ways = Pick<ServerOptions<Asker>, "edges" | "find" | "memberOf" | "contextOf">;
export interface Edges {
  readonly ways: Ways;
  /** Absent without a database. Routes change records through the same one. */
  readonly runner?: Runner;
}
type At = Parameters<Ways["contextOf"]>[1];

/** The log says whose code did not wait for something. */
const named =
  (plugin: string, answer: Edge["answer"]): Edge["answer"] =>
  (ctx, request) => {
    nameRequest({ plugin });
    return answer(ctx, request);
  };

/** Without a database an app has no workspace, so nobody gets as far as an edge. */
export function edgesOf(app: PreparedApp, open: OpenedDatabase | undefined, report: (entry: AppReport) => void): Edges {
  const edges = app.app.plugins.flatMap(({ key, answers, code }): Edge[] => {
    const { answer } = code;
    return answers && answer
      ? [{ key, answers, answer: named(key, (ctx, request) => answer.call(code, ctx, request)) }]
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
  const ways: Ways = {
    edges,
    // The app has one workspace, whatever a request calls it.
    find: async (by) => (by === "only" ? { id: workspaceId } : undefined),
    async memberOf(user, at) {
      const member = await reached(parts.data.at(at, (session) => roleStore.memberOf(session, user)));
      return member === undefined ? undefined : { kind: "member", member };
    },
    contextOf(key, at) {
      const about = described.get(key);
      if (about === undefined) {
        throw new TypeError("This plugin answers no requests.");
      }
      return contextFor(app, { ...parts, open }, { ...about, at });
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
  { runner, data, finder, open }: AppParts & { readonly open: OpenedDatabase },
  { name, described, at }: { readonly name: string; readonly described: Described; readonly at: At },
): GivenContext {
  const { workspaceId, asker } = at;
  const own = app.contextOf(name);
  return {
    ...{ settings: own.settings, actions: forEdges({ actions, byRoute }), described, failureOf },
    use: (capability) => own.use(capability),
    run: (action, input, repeatKey) =>
      runner.runAction({
        ...{ workspaceId, asker, cause: "request", action, input },
        ...(repeatKey === undefined ? {} : { key: repeatKey }),
      }),
    async find(question): Promise<Page> {
      const bearers = await reached(data.at(workspaceId, (session) => roleStore.principalsOf(session, asker)));
      // A workspace has no setting for its zone yet.
      const asking = { asker, bearers, now: new Date().toISOString(), zone: "UTC" };
      return finder.find(open.database, workspaceId, question, asking);
    },
  };
}

const away: readonly string[] = ["database.unavailable", "database.busy", "database.conflict", "database.too_slow"];

/** Whoever asks can only try again later. Any other error is a fault of the app or of the framework. */
export async function reached<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const isAway = error instanceof DatabaseError && away.includes(error.code);
    throw isAway ? new WorkspaceError(error) : error;
  }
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
