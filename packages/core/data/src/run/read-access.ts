// What a hook reads before the transaction (RFC 24 rule 54).
import type { Asker, Principal } from "@unpublished/access";
import {
  eachOf,
  type HistoryOptions,
  type HistoryPage,
  type ReadAccess,
  type ReadCollection,
} from "@unpublished/contracts";
import type { Database, Session } from "@unpublished/database";
import { type BearersIn, findingIn } from "../find/find.ts";
import { collectionIn, getWith, readableIn, type savesOf } from "../save/save.ts";
import { historyOf } from "./history-of.ts";

type Options = Parameters<typeof savesOf>[0] & {
  /** Without it, the clock of this computer. */
  readonly now?: (() => Date) | undefined;
};
type InSession = <T>(work: (session: Session) => Promise<T>) => Promise<T>;
type Reading = Options &
  Pick<Parameters<typeof findingIn>[0], "from" | "bearers" | "asker" | "workspaceId" | "inSession">;

/**
 * Each call is one `read` of `database`. Two of them can see two states, unless they share a transaction there. The mark
 * of a page is for `asker` alone.
 */
export const readFrom =
  (database: Database, options: Options) =>
  (workspaceId: string, readers: readonly Principal[] | BearersIn, asker: Asker | undefined): ReadAccess =>
  (name) => {
    const { name: from } = collectionIn(options.model, name);
    const inSession: InSession = (work) => database.read(workspaceId, work);
    if (typeof readers !== "function") {
      return reading({ ...options, workspaceId, asker, from, bearers: readers, inSession });
    }
    const ask = <T>(question: (collection: ReadCollection) => Promise<T>) =>
      inSession(async (session) =>
        question(
          reading({
            ...{ ...options, workspaceId, asker, from },
            bearers: await readers(session),
            inSession: (work) => work(session),
          }),
        ),
      );
    const find: ReadCollection["find"] = (...given) => ask((collection) => collection.find(...given));
    return {
      get: (...given) => ask((collection) => collection.get(...given)),
      find,
      each: eachOf(find),
      findOne: (...given) => ask((collection) => collection.findOne(...given)),
      exists: (...given) => ask((collection) => collection.exists(...given)),
      count: (...given) => ask((collection) => collection.count(...given)),
      sum: (...given) => ask((collection) => collection.sum(...given)),
      history: (...given) => ask((collection) => collection.history(...given)),
    };
  };

/** For whoever asks from outside, also about a member, whom code cannot read yet. */
export const historyFrom =
  (database: Database, options: Options) =>
  (
    workspaceId: string,
    readers: BearersIn,
    { collection, id }: { readonly collection: string; readonly id: string },
    asked?: HistoryOptions,
  ): Promise<HistoryPage> =>
    database.read(workspaceId, async (session) => {
      const now = (options.now?.() ?? new Date()).toISOString();
      const bearers = await readers(session);
      const asking = { collection: readableIn(options.model, collection), bearers, id, now };
      return historyOf({ ...options, session }, asking, asked);
    });

function reading(options: Reading): ReadCollection {
  const { model, from, bearers, inSession, now } = options;
  const collection = collectionIn(model, from);
  const at = () => (now?.() ?? new Date()).toISOString();
  return {
    ...findingIn({ ...options, now: at() }),
    get: (id, asked = {}) =>
      inSession((session) => getWith({ ...options, session, now: at() }, { collection, bearers, id }, asked)),
    history: (id, asked) =>
      inSession((session) => historyOf({ ...options, session }, { collection, bearers, id, now: at() }, asked)),
  };
}
