// Finds records for whoever asks (RFC 27 rules 1, 11 to 14, 19, 20, 24, 26, 42 and 43).
import type { Access, Asker, Principal, Rule } from "@unpublished/access";
import type { Json, Page, Ref } from "@unpublished/contracts";
import { type Database, DatabaseError, type Session, type Table } from "@unpublished/database";
import { collectionIn, entriesOf, type Model } from "@unpublished/schema";
import { type DataError, RaisedDataError } from "../error.ts";
import { type Guess, isSamePrincipal } from "../who/who.ts";
import { isOfRecords, markTooMany } from "./answer-size.ts";
import { certainOf } from "./certain.ts";
import { countOf } from "./count.ts";
import { isOneStatement, listedOf, listOf } from "./include.ts";
import { mostMs } from "./limits.ts";
import { withLists } from "./lists.ts";
import { type LastRecord, type MarkFor, type MarkKey, markedPage } from "./mark.ts";
import { orderMark } from "./order.ts";
import { type QuestionRead, type ReadQuestion, readQuestion } from "./read-question.ts";
import { unreadableIn, unreadableOf } from "./readable.ts";
import { checkStrong } from "./strong.ts";
import { type Sum, summedIn, sumOf } from "./sum.ts";

/** Looks up in the transaction of the question for whom it runs. If the question runs again, so does this. */
export type BearersIn = (session: Session) => Promise<readonly Principal[]>;

export interface Asking {
  readonly asker: Asker;
  /** Each of them has to be allowed. */
  readonly bearers: readonly Principal[] | BearersIn;
  /** For `bearers` that are looked up: who they were last time. The first statement then brings along who they are now. */
  readonly guess?: Guess | undefined;
  /** One moment for the whole question. */
  readonly now: string;
  /** The one of the workspace. */
  readonly zone: string;
  /** It has more time. */
  readonly job?: boolean;
  /** For a question of code: a list without a limit has every record, or there is an error. In an `include`, it is only a list. */
  readonly isComplete?: boolean;
  /** For one record: a field with several links gives the IDs that each of them may read. */
  readonly several?: "ids";
}
export interface Finder {
  /** In the transaction of an action, an error of the database stays as it is: only then the action is tried again. */
  find(database: Database | Session, workspaceId: string, question: unknown, asking: Asking): Promise<Page>;
}
/** Where records are found, and who may read them. */
export interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf" | "everywhere" | "wholly">;
}
interface Options extends Place {
  /** The first one writes. Without any, no page has a mark, and none that somebody sends is good. */
  readonly markKeys?: readonly MarkKey[];
  /** Absent: 5 seconds, and 60 in a job. */
  readonly questionMs?: typeof mostMs;
}

export function makeFinder({ markKeys = [], questionMs = mostMs, ...place }: Options): Finder {
  const { model } = place;
  /** Nothing if it does not count: then the question goes once more, and asks first who it is. */
  const guessed = async (
    database: Database,
    guess: Guess,
    question: unknown,
    { about, ms, bearers, ...asking }: Guessing,
  ): Promise<Page | undefined> => {
    const { workspaceId } = about;
    try {
      const { asked, list, isOne } = prepare(place, question, { ...asking, bearers: [guess.principal], ms });
      const alone = { alone: asking.several === "ids" ? "record" : "list" } as const;
      const options = { statementMs: ms, ...(isOne(workspaceId) && alone) };
      return await markedPage(markKeys, about.markFor(asked), (mark) =>
        database.read(workspaceId, (session) => list(session, mark, undefined, guess), options),
      );
    } catch (error) {
      const whoNow = () => inSession(database, { workspaceId, ms }, bearers);
      if (error instanceof DatabaseError && (await isAnswer(error, guess, whoNow))) {
        throw namedFor(error, ms);
      }
      guess.forget();
      return undefined;
    }
  };
  const finder: Finder = {
    async find(database, workspaceId, question, { asker, bearers, guess, job = false, ...asking }) {
      const ms = job ? questionMs.job : questionMs.usual;
      const markFor = (asked: ReadQuestion) => ({
        ...{ workspaceId, asker, order: orderMark(model, asked), after: asked.after },
        question: Object.fromEntries(entriesOf(question) ?? []) as { [name: string]: Json },
      });
      if (typeof bearers === "function") {
        const page =
          guess &&
          "read" in database &&
          (await guessed(database, guess, question, { ...asking, about: { workspaceId, markFor }, ms, bearers }));
        if (page) {
          return page;
        }
        return inSession(database, { workspaceId, ms }, async (session) =>
          finder.find(session, workspaceId, question, { ...asking, asker, job, bearers: await bearers(session) }),
        );
      }
      const { asked, list } = prepare(place, question, { ...asking, bearers, ms });
      return markedPage(markKeys, markFor(asked), (mark) =>
        inSession(database, { workspaceId, ms }, (session) => list(session, mark)),
      );
    },
  };
  return finder;
}

interface Guessing extends Pick<Asking, "now" | "zone" | "isComplete" | "several"> {
  readonly about: {
    readonly workspaceId: string;
    readonly markFor: (asked: ReadQuestion) => MarkFor & { readonly after: string | undefined };
  };
  readonly bearers: BearersIn;
  readonly ms: number;
}

interface Prepared extends Pick<Asking, "now" | "zone"> {
  readonly bearers: readonly Principal[];
  /** Only for code: whoever may not read everything is refused (rule 49). */
  readonly certain?: boolean;
  /** Only for code: what a field with several links gives, as for `listOf`. */
  readonly several?: "ids" | "rights";
  /** Only for code: the question is for the next page of this loop. */
  readonly loop?: object;
  /** Only for code: the name of a field that it adds up. */
  readonly sum?: string;
  /** A list without a limit has every record, or is refused if these are too many for one answer. */
  readonly isComplete?: boolean;
  /** For all its statements together. */
  readonly ms?: number;
}

/** Reads the question and refuses what nobody may ask. Only `list` reaches the database. */
export function prepare(
  { model, tables, access: rights }: Place,
  question: unknown,
  { bearers, now, zone, certain = false, several, loop, sum, isComplete = false, ms = mostMs.usual }: Prepared,
) {
  const access = askedOnce(rights, bearers);
  const read = readQuestion(
    model,
    question,
    { now: Date.parse(now), zone },
    { takesSeveral: several !== undefined, isComplete },
  );
  const collection = read.collection && collectionIn(model, read.collection);
  const rule = collection && access.ruleOf(bearers, `${collection.name}.read`);
  if (rule?.never ?? isText(question)) {
    throw new RaisedDataError("access.denied", "There is no such collection, or you may not read it.");
  }
  if (!read.ok) {
    const error = faultsOf(read);
    throw read.faults.every(isOfRecords) ? markTooMany(error) : error;
  }
  const given = read.question;
  const summed = sum === undefined ? undefined : summedIn(collectionIn(model, given.collection), sum);
  const asked = certain ? certainOf({ model, access, bearers }, given, summed?.part) : given;
  const readers = { model, access, principals: bearers };
  const added = summed && unreadableIn(readers, asked.collection, [{ name: summed.name, field: summed.part }]);
  const unreadable = [...new Set([...(added ?? []), ...unreadableOf(readers, asked).map(({ name }) => name)])];
  if (unreadable.length > 0) {
    const message = `You may not read this on every record, so a question cannot use it: ${unreadable.join(", ")}.`;
    throw new RaisedDataError("access.field_not_readable", message, unreadable);
  }
  const place = { model, tables, access, bearers, readable: readableBy({ model, access }, bearers) };
  const within = (whole: Session): Session => {
    checkStrong(whole, asked.strong);
    return whole.within(ms);
  };
  return {
    asked,
    /** One statement gives the whole answer, so it needs no transaction. */
    isOne: (workspaceId: string) => isOneStatement(place, { ...asked, several }, workspaceId),
    /** With `ids`, only what fits among these records. */
    async list(whole: Session, mark?: LastRecord, ids?: readonly string[], guess?: Guess) {
      const session = within(whole);
      const found = await listOf(
        session,
        place,
        { ...asked, several, loop, ...(mark && { mark }), ...(guess && { guess }) },
        ids,
      );
      const count = asked.count && (await countOf(session, listedOf(place, asked), asked.count));
      const records = isComplete ? found.records.map((record) => withLists(asked, record)) : found.records;
      return { ...found, records, ...(count && { count }) };
    },
    /** How many there are on all pages together. */
    async count(whole: Session) {
      return (await countOf(within(whole), listedOf(place, asked), "exact")).count;
    },
    async sum(whole: Session): Promise<Sum> {
      if (summed === undefined) {
        throw new TypeError("Nobody said which field to add up.");
      }
      return sumOf(within(whole), listedOf(place, asked), summed);
    },
  };
}

/** For one question: its parts ask for the same rules again and again, and those of these principals do not change meanwhile. */
function askedOnce(access: Place["access"], bearers: readonly Principal[]): Place["access"] {
  const known = new Map<string, Rule>();
  const ruleOf: Access["ruleOf"] = (principals, right) => {
    if (principals !== bearers) {
      return access.ruleOf(principals, right);
    }
    const rule = known.get(right) ?? access.ruleOf(bearers, right);
    known.set(right, rule);
    return rule;
  };
  return { ...access, ruleOf };
}

/** Which records of another collection each of them may read. */
export const readableBy =
  (
    { model, access }: Pick<Options, "model"> & { readonly access: Pick<Access, "ruleOf"> },
    bearers: readonly Principal[],
  ) =>
  (related: Ref) =>
    access.ruleOf(bearers, `${collectionIn(model, related).name}.read`).where;

/** Whether `from` is a text. Only then an unknown name is hidden like a collection that nobody may read. */
const isText = (question: unknown) => typeof entriesOf(question)?.get("from") === "string";

/** All faults at once. None of them shows a value. */
function faultsOf({ code, faults }: Extract<QuestionRead, { ok: false }>): DataError {
  const message = faults.map(({ field, message: text }) => (field ? `${field}: ${text}` : text)).join(" ");
  return new RaisedDataError(code, message, [...new Set(faults.flatMap(({ field }) => field || []))]);
}

/**
 * Whether an error of the database is the answer, though the question was written for the roles of a guess. By name, so that a new
 * code goes the careful way. All of them say nothing about the question, and whoever asked once more would wait twice.
 */
const comesAtOnce: ReadonlySet<string> = new Set(["database.busy", "database.conflict", "database.unavailable"]);
async function isAnswer(
  { code }: DatabaseError,
  guess: Guess,
  whoNow: () => Promise<readonly Principal[]>,
): Promise<boolean> {
  if (comesAtOnce.has(code)) {
    // Somebody may have locked a table that only the old roles need, so the next question asks first who it is.
    if (code !== "database.busy") {
      guess.forget();
    }
    return true;
  }
  const [now, ...others] = await whoNow().catch((error: unknown) => {
    guess.forget();
    throw error;
  });
  return now !== undefined && others.length === 0 && isSamePrincipal(now, guess.principal);
}

const failuresIn = (ms: number) =>
  ({
    "database.unavailable": ["workspace.unavailable", "The workspace cannot be reached. Try again later."],
    "database.busy": ["system.busy", "Too much is going on at once. Try again."],
    "database.conflict": ["system.busy", "Too much is going on at once. Try again."],
    "database.too_slow": ["data.query_too_slow", `This question took longer than ${ms / 1000} seconds.`],
  }) as const;

async function inSession<T>(
  database: Database | Session,
  { workspaceId, ms }: { readonly workspaceId: string; readonly ms: number },
  run: (session: Session) => Promise<T>,
): Promise<T> {
  if (!("read" in database)) {
    if (database.workspaceId !== workspaceId) {
      throw new TypeError("This transaction belongs to another workspace.");
    }
    return run(database);
  }
  try {
    return await database.read(workspaceId, run, { statementMs: ms });
  } catch (error) {
    throw namedFor(error, ms);
  }
}

function namedFor(error: unknown, ms: number): unknown {
  const failures = failuresIn(ms);
  const code = error instanceof DatabaseError ? error.code : "";
  if (!Object.hasOwn(failures, code)) {
    return error;
  }
  const [known, message] = failures[code as keyof typeof failures];
  return new RaisedDataError(known, message);
}
