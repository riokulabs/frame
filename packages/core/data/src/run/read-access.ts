// What code reads outside of a change: a route, a job, or a hook before the transaction. Members too.
import type { Asker, Principal } from "@unpublished/access";
import { eachOf, type ReadAccess, type ReadCollection } from "@unpublished/contracts";
import type { Database, Session } from "@unpublished/database";
import { askedAgain, type BearersIn, findingIn } from "../find/find.ts";
import { getWith, readableIn, type savesOf } from "../save/save.ts";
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
    const { name: from } = readableIn(options.model, name);
    const inSession: InSession = (work) => database.read(workspaceId, work);
    if (typeof readers !== "function") {
      const own = reading({ ...options, workspaceId, asker, from, bearers: readers, inSession });
      const page: ReadCollection["page"] = (question, more) => askedAgain(question, () => own.page(question, more));
      return { ...own, page, each: eachOf(page) };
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
    const page: ReadCollection["page"] = (question, more) =>
      askedAgain(question, () => ask((collection) => collection.page(question, more)));
    return {
      get: (...given) => ask((collection) => collection.get(...given)),
      find: (...given) => ask((collection) => collection.find(...given)),
      page,
      each: eachOf(page),
      findOne: (...given) => ask((collection) => collection.findOne(...given)),
      exists: (...given) => ask((collection) => collection.exists(...given)),
      count: (...given) => ask((collection) => collection.count(...given)),
      sum: (...given) => ask((collection) => collection.sum(...given)),
      history: (...given) => ask((collection) => collection.history(...given)),
    };
  };

function reading(options: Reading): ReadCollection {
  const { model, from, bearers, inSession, now } = options;
  const collection = readableIn(model, from);
  const at = () => (now?.() ?? new Date()).toISOString();
  return {
    ...findingIn({ ...options, now: at() }),
    get: (id, asked = {}) =>
      inSession((session) => getWith({ ...options, session, now: at() }, { collection, bearers, id }, asked)),
    history: (id, asked) =>
      inSession((session) => historyOf({ ...options, session }, { collection, bearers, id, now: at() }, asked)),
  };
}
