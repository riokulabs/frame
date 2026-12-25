// What a hook reads before the transaction (RFC 24 rule 54).
import type { Principal } from "@unpublished/access";
import type { ReadAccess, ReadCollection } from "@unpublished/contracts";
import type { Database, Session } from "@unpublished/database";
import { type BearersIn, findingIn } from "../find/find.ts";
import { collectionIn, get, type savesOf } from "../save/save.ts";

type Options = Parameters<typeof savesOf>[0] & {
  /** Without it, the clock of this computer. */
  readonly now?: (() => Date) | undefined;
};
type InSession = <T>(work: (session: Session) => Promise<T>) => Promise<T>;

/** Each call is one `read` of `database`. Two of them can see two states, unless they share a transaction there. */
export const readFrom =
  (database: Database, options: Options) =>
  (workspaceId: string, readers: readonly Principal[] | BearersIn): ReadAccess =>
  (name) => {
    const { name: from } = collectionIn(options.model, name);
    const inSession: InSession = (work) => database.read(workspaceId, work);
    if (typeof readers !== "function") {
      return reading(options, from, readers, inSession);
    }
    const ask = <T>(question: (collection: ReadCollection) => Promise<T>) =>
      inSession(async (session) => question(reading(options, from, await readers(session), (work) => work(session))));
    return {
      get: (...given) => ask((collection) => collection.get(...given)),
      find: (...given) => ask((collection) => collection.find(...given)),
      findOne: (...given) => ask((collection) => collection.findOne(...given)),
      exists: (...given) => ask((collection) => collection.exists(...given)),
      count: (...given) => ask((collection) => collection.count(...given)),
      sum: (...given) => ask((collection) => collection.sum(...given)),
    };
  };

function reading(options: Options, from: string, bearers: readonly Principal[], inSession: InSession): ReadCollection {
  const collection = collectionIn(options.model, from);
  return {
    ...findingIn({ ...options, from, bearers, now: (options.now?.() ?? new Date()).toISOString(), inSession }),
    get: (id, asked = {}) => inSession((session) => get({ ...options, session }, { collection, bearers, id }, asked)),
  };
}
