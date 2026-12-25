// The routes of a running app: what each request for one of them reaches, and what the caller hears if it fails.
import type { Asker } from "@unpublished/access";
import type { Failure, ReadAccess, ReadCollection } from "@unpublished/contracts";
import { makeRecordStore, roleStore } from "@unpublished/data";
import type { FindRoute, RouteCall, RouteMember, RouteOutcome } from "@unpublished/http";
import { type FoundRoute, type RouteCaller, RouteRefusal, routeKind, runRoute } from "@unpublished/routes";
import type { ShownError } from "../observe/observe.ts";
import { tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { failureOf, reached } from "./edge-context.ts";
import type { OpenedDatabase } from "./open.ts";
import type { KnownCause } from "./reporter.ts";
import { databaseForRequest, RequestEnded } from "./request-database.ts";

export interface RouteFailure {
  /** The method and the address, as its author wrote them. */
  readonly route: string;
  readonly error: ShownError;
  readonly known?: KnownCause;
}
export interface RouteOptions {
  readonly show: (error: unknown) => ShownError;
  readonly report: (failure: RouteFailure) => void;
}

export function findRouteIn(
  app: PreparedApp,
  open: OpenedDatabase | undefined,
  options: RouteOptions,
): FindRoute<Asker> {
  const router = app.entries.of(routeKind);
  const recordsFor = open === undefined || app.database === undefined ? undefined : recordsOn(app, open);
  const collections = [...app.model.collections, ...app.model.core].map(({ name }) => name);
  return (method, path) => {
    const found = router.find(method, path);
    if (found === undefined || "allowed" in found) {
      return found;
    }
    return {
      isOpen: found.route.isOpen,
      begin: () => callFor(found, { ...options, collections, records: recordsFor?.() }),
    };
  };
}

const readsWithoutRights: KnownCause = {
  what: "is open to anybody and asked for records, but nobody's rights count there",
  fix: "add runsAs with a role that may read them, once a route can have one. Or let only members in.",
};

/** What one request reaches in the database. */
interface RequestRecords {
  readonly store: Pick<ReturnType<typeof makeRecordStore>, "at" | "read">;
  end(): void;
}

function recordsOn(app: PreparedApp, { database }: OpenedDatabase): () => RequestRecords {
  const { model, actions } = app;
  const options = { model, tables: tablesFor(app, database.engine), access: app, catalog: actions.catalog };
  return () => {
    const request = databaseForRequest(database);
    return { store: makeRecordStore(request.database, options), end: request.end };
  };
}

interface CallOptions extends RouteOptions {
  readonly collections: readonly string[];
  /** Absent for an app without a database. It has no members, so only open routes get as far as this. */
  readonly records: RequestRecords | undefined;
}

function callFor(found: FoundRoute, { collections, records, show, report }: CallOptions): RouteCall<Asker> {
  let hasEnded = false;
  return {
    async memberOf(user, workspaceId) {
      if (records === undefined) {
        return undefined;
      }
      const member = await reached(records.store.at(workspaceId, (at) => roleStore.memberOf(at, user)));
      return member === undefined ? undefined : { kind: "member", member };
    },
    async answer(member): Promise<RouteOutcome> {
      try {
        const caller = member && records && callerOf(member, records.store);
        return await runRoute(found, { collections, ...(caller && { caller }) });
      } catch (error) {
        const refusal = error instanceof RouteRefusal ? error : undefined;
        const failure: Failure | undefined = refusal?.failure ?? failureOf(error);
        // Its code went on after the caller had left. That is no mistake, unless it used the data of another request.
        const isLate = hasEnded && error instanceof RequestEnded;
        if (!isLate && (failure === undefined || refusal?.isFaultOfRoute)) {
          report({ route: found.route.name, error: show(error), ...(refusal && { known: readsWithoutRights }) });
        }
        return { failure: failure ?? { code: "system.unexpected" } };
      }
    },
    end() {
      hasEnded = true;
      records?.end();
    },
  };
}

function callerOf({ workspaceId, asker }: RouteMember<Asker>, store: RequestRecords["store"]): RouteCaller {
  const principals = () => reached(store.at(workspaceId, (at) => roleStore.principalsOf(at, asker)));
  /** The roles are looked up for each question, so a right that ended counts at once. */
  const ask = async <T>(name: string, question: (collection: ReadCollection) => Promise<T>): Promise<T> => {
    const bearers = await principals();
    return reached(question(store.read(workspaceId, bearers)(name)));
  };
  const collectionOf = (name: string): ReadCollection => ({
    get: (id, options) => ask(name, (collection) => collection.get(id, options)),
    find: (question, options) => ask(name, (collection) => collection.find(question, options)),
    findOne: (values, options) => ask(name, (collection) => collection.findOne(values, options)),
    exists: (values) => ask(name, (collection) => collection.exists(values)),
  });
  return {
    mayOnlyRead: asker.kind === "token" && asker.scope !== "everything",
    // Agents and services cannot call a route yet, so nobody else has roles here.
    roles: async () => (await principals()).flatMap((one) => (one.kind === "member" ? one.roles : [])),
    data: collectionOf as ReadAccess,
  };
}
