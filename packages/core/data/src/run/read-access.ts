// What code reads outside of a change: a route, a job, or a hook before the transaction. Members too.
import type { Asker, Principal } from "@unpublished/access";
import { eachOf, type ReadAccess, type ReadCollection } from "@unpublished/contracts";
import { type Database, DatabaseError, type Session } from "@unpublished/database";
import { askedAgain, type BearersIn, findingIn, type GuessedBearers } from "../find/find.ts";
import { getWith, readableIn, type savesOf } from "../save/save.ts";
import { type Guess, isAnswer } from "../who/who.ts";
import { historyOf } from "./history-of.ts";

type Options = Parameters<typeof savesOf>[0] & {
  /** Without it, the clock of this computer. */
  readonly now?: (() => Date) | undefined;
};
type InSession = <T>(work: (session: Session) => Promise<T>) => Promise<T>;
type Reading = Options &
  Pick<Parameters<typeof findingIn>[0], "from" | "bearers" | "asker" | "workspaceId" | "guess" | "inSession">;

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
    const as = (session: Session, bearers: readonly Principal[], guess?: Guess) =>
      reading({ ...options, workspaceId, asker, from, bearers, guess, inSession: (work) => work(session) });
    const ask = <T>(question: (collection: ReadCollection) => Promise<T>) =>
      inSession(async (session) => question(as(session, await readers(session))));
    const askFirst = <T>(question: (collection: ReadCollection) => Promise<T>) =>
      askWithGuess({ readers, inSession, as }, question);
    const page: ReadCollection["page"] = (question, more) =>
      askedAgain(question, () => askFirst((collection) => collection.page(question, more)));
    return {
      get: (...given) => askFirst((collection) => collection.get(...given)),
      find: (...given) => askFirst((collection) => collection.find(...given)),
      page,
      each: eachOf(page),
      findOne: (...given) => askFirst((collection) => collection.findOne(...given)),
      exists: (...given) => askFirst((collection) => collection.exists(...given)),
      count: (...given) => ask((collection) => collection.count(...given)),
      sum: (...given) => ask((collection) => collection.sum(...given)),
      history: (...given) => ask((collection) => collection.history(...given)),
    };
  };

interface Askers {
  readonly readers: BearersIn;
  readonly inSession: InSession;
  readonly as: (session: Session, bearers: readonly Principal[], guess?: Guess) => ReadCollection;
}
/** For a question that begins with a list. If it is the first one of its transaction, its answer also says who asks. */
async function askWithGuess<T>(
  { readers, inSession, as }: Askers,
  question: (collection: ReadCollection) => Promise<T>,
): Promise<T> {
  const asUsual = async (session: Session) => question(as(session, await readers(session)));
  /** Until the database has said that it is right. */
  let open: Guess | undefined;
  const asGuessed = async (session: Session, { bearers, guess }: GuessedBearers) => {
    open = guess;
    const said = () => {
      open = undefined;
      guess.said?.();
    };
    try {
      const answer = await question(as(session, bearers, { ...guess, said }));
      if (open === undefined) {
        return answer;
      }
    } catch (error) {
      if (open === undefined || error instanceof DatabaseError) {
        throw error;
      }
    }
    // Nobody has said it, or it is another one. Nothing has failed, so the question goes once more at the same moment.
    guess.forget();
    open = undefined;
    return asUsual(session);
  };
  try {
    return await inSession((session) => {
      const guessed = readers.guessed?.(session);
      return guessed ? asGuessed(session, guessed) : asUsual(session);
    });
  } catch (error) {
    const whoNow = () => inSession(readers);
    if (open === undefined || !(error instanceof DatabaseError) || (await isAnswer(error, open, whoNow))) {
      throw error;
    }
    open.forget();
    return inSession(asUsual);
  }
}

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
