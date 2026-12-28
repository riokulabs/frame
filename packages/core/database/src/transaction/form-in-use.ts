// Which form of the framework's own tables a server writes, and up to which moment all that it wrote in an older one has ended.
// `contract` waits for that moment before it takes away what only the older form has.
import type { Pool } from "../connect/connect.ts";
import { unavailable } from "./errors.ts";

/**
 * The form of the framework's own tables that this version knows. It rises with each version that changes one of them, or how something
 * is written into one. Until the first release it stays 1, and a database from that time is made anew.
 */
export const ownForm = 1;
/** Its one row says for which versions the database is. */
export const formTable = "sys_form";

type AnyPool = Pick<Pool, "use">;
interface FormNumbers {
  /** The lowest form that may still use the database. */
  readonly oldest: number;
  /** The highest form whose new columns all have their values. */
  readonly filled: number;
}
/** Asks inside the transaction that has begun. */
type Read = () => Promise<FormNumbers>;

/**
 * What a version does with a column that takes the place of another one, so that two versions, and two servers of the same one, always
 * read what the other wrote:
 *
 * | Stage | It writes | It reads |
 * | --- | --- | --- |
 * | `old` | the old column, and empties the new one | the old one |
 * | `both` | both | the new one, or the old one if that is empty |
 * | `new` | the new one | the new one |
 */
export type FormStage = "old" | "both" | "new";

/** The database ends a transaction in which nothing is sent after 10 seconds, also when its client is gone. */
const afterBreakMs = 15_000;

/** One transaction. It counts from before it asks for the form, so `contract` never misses one that read an old number. */
export interface OpenTransaction {
  /** For a column that this form of our own tables brings in place of another one. */
  stage(form: number, read: Read): Promise<FormStage>;
  /** Right before saving. Throws if this process was silent for so long that `contract` takes it for one that is gone. */
  mayStillSave(): void;
  /** `isCertain`: the server has ended it. If the connection broke, it may still be saving. */
  left(isCertain: boolean): void;
}

export class FormInUse {
  readonly #own: number;
  readonly #isSilent: () => boolean;
  readonly #open = new Set<object>();
  #isClosed = false;
  /** A new one with each look, so that the answer to a question from before it counts only for those that began before it. */
  #answer: { numbers?: FormNumbers } = {};

  constructor(own: number, isSilent: () => boolean) {
    this.#own = own;
    this.#isSilent = isSilent;
  }

  enter(): OpenTransaction {
    const one = {};
    this.#open.add(one);
    const answer = this.#answer;
    return {
      stage: async (form, read) => {
        answer.numbers ??= await read();
        return stageIn(answer.numbers, form, this.#own);
      },
      mayStillSave: () => {
        if (this.#isClosed || this.#isSilent()) {
          throw unavailable();
        }
      },
      left: (isCertain) => {
        if (isCertain) {
          this.#open.delete(one);
        } else {
          setTimeout(() => this.#open.delete(one), afterBreakMs).unref();
        }
      },
    };
  }

  /** From now on nothing is saved any more. Gives whether nothing is still being saved. */
  close(): boolean {
    this.#isClosed = true;
    return this.#open.size === 0;
  }

  /** From now on, each transaction asks anew. Gives whether all that were open at this moment have ended. */
  look(): () => boolean {
    this.#answer = {};
    const open = [...this.#open];
    return () => open.every((one) => !this.#open.has(one));
  }
}

/** In a newer database, nothing that this version could write would be right. */
function stageIn({ oldest, filled }: FormNumbers, form: number, own: number): FormStage {
  if (!(oldest <= own)) {
    throw unavailable();
  }
  return oldest < form ? "old" : filled < form ? "both" : "new";
}

/** Of a pool that nobody tracks, as in a command. Each transaction asks for itself. */
export const stageAlone = async (form: number, read: Read): Promise<FormStage> => stageIn(await read(), form, ownForm);

const inUse = new WeakMap<AnyPool, FormInUse>();

/** From now on, the transactions of this pool are counted. The signs of life say up to when they have ended. */
export function trackForms(pool: AnyPool, own: number, isSilent: () => boolean): FormInUse {
  const made = new FormInUse(own, isSilent);
  inUse.set(pool, made);
  return made;
}
export const formsOf = (pool: AnyPool): FormInUse | undefined => inUse.get(pool);

/** Counts `work` as one transaction of this pool, also if it writes over another connection. */
export async function countedOn<T>(pool: AnyPool, work: () => Promise<T>): Promise<T> {
  const open = formsOf(pool)?.enter();
  try {
    return await work();
  } finally {
    open?.left(true);
  }
}
