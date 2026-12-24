// Finds records for whoever asks (RFC 27 rules 1, 11 to 14, 19, 20, 24 and 43).
import type { Access, Asker, Principal } from "@unpublished/access";
import type { Json, Page, Ref } from "@unpublished/contracts";
import { type Database, DatabaseError, type Session, type Table } from "@unpublished/database";
import { collectionIn, entriesOf, type Model } from "@unpublished/schema";
import { DataError } from "../error.ts";
import { listOf } from "./include.ts";
import { type MarkFor, type MarkKey, readMark, writeMark } from "./mark.ts";
import { orderMark } from "./order.ts";
import { type Included, type QuestionRead, type ReadQuestion, readQuestion } from "./read-question.ts";
import { unreadableOf } from "./readable.ts";

export interface Asking {
  readonly asker: Asker;
  /** Each of them has to be allowed. */
  readonly bearers: readonly Principal[];
  /** One moment for the whole question. */
  readonly now: string;
  /** The one of the workspace. */
  readonly zone: string;
  readonly job?: boolean;
}
export interface Finder {
  /** In the transaction of an action, an error of the database stays as it is: only then the action is tried again. */
  find(database: Database | Session, workspaceId: string, question: unknown, asking: Asking): Promise<Page>;
}
interface Options {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf" | "everywhere">;
  /** The first one writes. Without any, no page has a mark, and none that somebody sends is good. */
  readonly markKeys?: readonly MarkKey[];
}

export function makeFinder({ model, tables, access, markKeys = [] }: Options): Finder {
  return {
    async find(database, workspaceId, question, { asker, bearers, now, zone }) {
      const read = readQuestion(model, question, { now: Date.parse(now), zone });
      const collection = read.collection && collectionIn(model, read.collection);
      const rule = collection && access.ruleOf(bearers, `${collection.name}.read`);
      if (rule?.never ?? isText(question)) {
        throw new DataError("access.denied", "There is no such collection, or you may not read it.");
      }
      if (!read.ok) {
        throw faultsOf(read);
      }
      const asked = supported(read.question);
      const unreadable = unreadableOf({ model, access, principals: bearers }, asked).map(({ name }) => name);
      if (unreadable.length > 0) {
        const message = `You may not read this on every record, so a question cannot use it: ${unreadable.join(", ")}.`;
        throw new DataError("access.field_not_readable", message, unreadable);
      }
      const place = { model, tables, access, bearers, readable: readableBy({ model, access }, bearers) };
      const about: MarkFor = {
        ...{ workspaceId, asker, order: orderMark(model, asked) },
        question: Object.fromEntries(entriesOf(question) ?? []) as { [name: string]: Json },
      };
      const mark = asked.after === undefined ? undefined : await readMark(markKeys, about, asked.after);
      const { last, ...page } = await inSession(database, workspaceId, (session) =>
        listOf(session, place, { ...asked, ...(mark && { mark }) }),
      );
      return last === undefined || markKeys.length === 0
        ? page
        : { ...page, next: await writeMark(markKeys, about, last) };
    },
  };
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
  return new DataError(code, message, [...new Set(faults.flatMap(({ field }) => field || []))]);
}

/** Leaving one out without a word would answer another question. */
function supported(question: ReadQuestion): ReadQuestion {
  const { include, count, strong } = question;
  const asked = { include: include.some(isFromOtherSide) || undefined, count, strong: strong || undefined };
  const missing = Object.entries(asked).flatMap(([name, value]) => (value === undefined ? [] : [name]));
  if (missing.length > 0) {
    throw new Error(`A question cannot have this yet: ${missing.join(", ")}.`);
  }
  return question;
}

/** Several records for each one of the page, at any level. */
const isFromOtherSide = ({ isSingle, question }: Included): boolean =>
  !isSingle || question.include.some(isFromOtherSide);

const failures = {
  "database.unavailable": ["workspace.unavailable", "The workspace cannot be reached. Try again later."],
  "database.busy": ["system.busy", "Too much is going on at once. Try again."],
  "database.conflict": ["system.busy", "Too much is going on at once. Try again."],
  "database.too_slow": ["data.query_too_slow", "This question took longer than 5 seconds."],
} as const;

async function inSession<T>(
  database: Database | Session,
  workspaceId: string,
  run: (session: Session) => Promise<T>,
): Promise<T> {
  if (!("read" in database)) {
    if (database.workspaceId !== workspaceId) {
      throw new TypeError("This transaction belongs to another workspace.");
    }
    return run(database);
  }
  try {
    return await database.read(workspaceId, run);
  } catch (error) {
    const code = error instanceof DatabaseError ? error.code : "";
    if (Object.hasOwn(failures, code)) {
      const [known, message] = failures[code as keyof typeof failures];
      throw new DataError(known, message);
    }
    throw error;
  }
}
