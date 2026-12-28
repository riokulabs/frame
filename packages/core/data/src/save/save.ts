// What `actions` gets from this package to save records (RFC 24), and what the rest of it may use from this folder.
import type { Asker, Principal } from "@unpublished/access";
import type { DataAccess, Json, ReadAccess, RecordValues, Ref, Seen } from "@unpublished/contracts";
import type { Happened } from "./happened.ts";

export { DataError, isWrongQuestion, noteCall, notYet, RaisedDataError, RefusedWriteError } from "../error.ts";
export {
  type About,
  type AskingPast,
  type Changing,
  mostRecords,
  type PastPlace,
  type ReadPast,
  type Remove,
  type Removed,
  type Removing,
  type Restore,
  type Restored,
  type Restoring,
} from "./apply.ts";
export { savesOf } from "./begin.ts";
export { columnsOf } from "./columns.ts";
export { asSaved } from "./content.ts";
export { restrictedIn, valuesOf } from "./current.ts";
export { mostEvents } from "./events.ts";
export { type FillPlace, fillRecords } from "./fill.ts";
export { getWith } from "./get.ts";
export type { Happened } from "./happened.ts";
export { endJob, mostOfOneRequest, writeJobs } from "./jobs.ts";
export { isReadable, loadedWithLinks } from "./links.ts";
export { loadedFor } from "./loaded.ts";
export type { Place } from "./lock.ts";
export { type LockedRow, lockWithWho } from "./lock-with-who.ts";
export { endOf } from "./made.ts";
export { changeMember, lockMember, ofCore } from "./of-core.ts";
export { collectionIn, isId, readableIn, type StoredPast, tableIn } from "./places.ts";
export { inReach, outOfReach } from "./reach.ts";
export { answersIn, claimKey, saveAnswer } from "./request-key.ts";
export { hasCondition, type NextRecord, refusalOf, rightBy } from "./rights.ts";
export { addLinks, checkSeveral, countLinks, linksOfAll, removeLinks } from "./several-links.ts";
export { secretCounts } from "./still-counts.ts";
export { refuseFixed, refuseLocked } from "./transition.ts";
export { checkSeen, hasVersion, openNames } from "./versions.ts";
export { type CodePlace, readForCode, saveWorkedOut } from "./work-out.ts";
export { setLinks, writeRows } from "./write.ts";

/** The place in the database where something runs. `actions` only passes it on. */
export interface At {
  readonly workspaceId: string;
}

/** The action or a hook, as the history names it (rule 34). */
export interface ChangePart {
  readonly name: string;
  /** Absent when nobody asked: for a migration, and for the operator, who adds a member with their first roles (RFC 38 rule 25). */
  readonly by?: Asker;
  /** The place of the part that caused this one. */
  readonly causedBy?: number;
  /** An action of the model that the request itself named (rules 14 and 28). */
  readonly asked?: true;
}

export interface CommitHead {
  readonly id: string;
  readonly now: string;
  /** Gives the same IDs in the same order in each try. */
  readonly newId: () => string;
  readonly action: string;
  readonly cause: "request" | "job" | "import" | "command" | "migration" | "sign_up";
  /** RFC 23 rule 36. */
  readonly caller: string;
  /** The person, also when an agent acts. */
  readonly member?: string;
  /**
   * Called with `true` right before the action waits for a thing that others are taking, such as a room, and with `false` when it
   * has it. If neither comes after the first one, it never got it.
   */
  readonly waits?: (isWaiting: boolean) => void;
}

/** The values are by the name of the field. */
export interface Change {
  readonly collection: Ref;
  readonly id: string;
  readonly kind: "create" | "update" | "delete" | "restore" | "merge";
  readonly version: number;
  readonly before?: RecordValues;
  readonly after?: RecordValues;
}

export interface Emitted {
  readonly name: string;
  readonly record: string;
  /** The place of the part that emitted it. */
  readonly part: number;
}

/** The token says which try of the job this is. */
export interface JobInTry {
  readonly id: string;
  readonly token: string;
}

/** A job that the action enqueued. */
export interface NewJob {
  readonly name: string;
  readonly input: Json;
  /** In how many seconds it is due. */
  readonly after: number;
  /** Whoever began the request, also if the action runs with a role of its own. */
  readonly asker: Asker;
  /** The ID of the secret that began the request, if a token asks. */
  readonly secret?: string;
  /** The number of the request. A job that another one started has that of the first. */
  readonly request: string;
  /** Only for a job that another job starts. Such jobs are counted. */
  readonly chain?: Readonly<Record<string, number>>;
  /** How many jobs may follow from the request, if a job in this chain stated it. It is the same for all of one change. */
  readonly upTo?: number;
}

export interface PartAccess {
  /** Its place among the parts of the action, for the events that it emits. */
  readonly place: number;
  readonly data: DataAccess;
  /** After `create`: the same caller has made this record before (rule 28). */
  readonly repeated: boolean;
  move(
    collection: string,
    id: string,
    transition: string,
    values: RecordValues,
    seen?: Seen,
  ): Promise<{ readonly version: number }>;
  /** Brings a deleted record back. No code has this: it calls the action of the model. */
  restore(collection: string, id: string): Promise<{ readonly version: number }>;
}

/** The conditions of the right to the action hold for its target, with the rights of whoever asked. */
export interface AskedAction {
  readonly name: string;
  readonly askers: readonly Principal[];
}

/** A record that the input of an action names. */
export interface NamedRecord {
  /** Its whole name, as in `ctx.data`. */
  readonly collection: string;
  readonly id: string;
  /** Each of them has to be allowed to read it. */
  readonly readers: readonly Principal[];
  /** Only for the target of an action from code (RFC 23 rule 6). */
  readonly action?: AskedAction;
  /** It is looked for among those that can still come back at this time, because the action restores it. */
  readonly restoredAt?: string;
}

/** What the database said about somebody with a token when they last asked. */
export interface LastTime {
  /**
   * Their roles. They decide only how the first statement is written, so nothing is refused for them. Nothing in a second try, and for
   * whoever comes for the first time or without a token.
   */
  roles(asker: Asker): readonly Principal[] | undefined;
  /**
   * As the first statement of the transaction: locks the one record that this action changes, and says whether those roles hold now.
   * `true`: they do, and `begin` has the record. `false`: ask who it is, and go on in this transaction as without them. If somebody else
   * asks by now, all of it runs once more without them.
   */
  lock(asker: Asker, action: string, named: NamedRecord & { readonly seen?: Seen }): Promise<boolean>;
  /** What the database has just said. */
  remember(asker: Asker, found: readonly Principal[]): void;
}

/** One try of one action. */
export interface Save {
  /** Something is allowed only if each of `bearers` may do it. */
  part(part: ChangePart, bearers: readonly Principal[]): PartAccess;
  /**
   * Step 9 of RFC 23. With `areFound`, `missing` of the same try has just found all of them. Then it asks again only if the action
   * changes one of these collections, because it waits for the locks first. `isSent`: the input of the request names it. If the action
   * of the model that was asked for saves a link to it, the link is not looked up again.
   */
  load(
    named: readonly (NamedRecord & { readonly seen?: Seen; readonly isSent?: true })[],
    options?: { readonly areFound?: boolean },
  ): Promise<void>;
  /** The places of those that their readers may not read now, or that are not there. It locks none of them. */
  missing(named: readonly NamedRecord[]): Promise<readonly number[]>;
  /** Whether this try gave the record to code that runs for the same readers, by its input, by reading or by changing it. */
  hasRead(record: Pick<NamedRecord, "id" | "readers">): boolean;
  /** Only the records and fields that each reader may read, and never a secret. */
  changed(readers: readonly Principal[]): readonly Change[];
  /**
   * Step 11 of RFC 23. `follow` is called once all is checked and before the history is written. It can add to `jobs`, and what it throws
   * ends the action. It calls `settle` before code of an app runs, so that nothing is refused after that code has heard of it.
   */
  end(
    events: readonly Emitted[],
    jobs?: readonly NewJob[],
    follow?: (happened: readonly Happened[], settle: () => Promise<void>) => Promise<void>,
  ): Promise<void>;
}

export interface RequestKey {
  readonly caller: string;
  readonly action: string;
  readonly key: string;
  /** The request has the cause `job`. Its key does not end after 24 hours, so that a job runs once (rule 52). */
  readonly ofJob: boolean;
  /** For the ID of a signed message. Without it, a key counts for 24 hours. */
  readonly keptFor?: "30 days" | "always";
  /** When the request came. */
  readonly now: string;
}

export interface Attempt {
  /** For the roles of the caller, which are read again. */
  readonly at: At;
  /** For whoever asks once more. Absent: the store knows nobody from last time. */
  readonly lastTime?: LastTime;
  /** Waits for somebody who is saving the same key. After "there" and "busy" the transaction can only end. */
  claimKey(key: RequestKey, inputHash: string): Promise<"new" | "there" | "busy">;
  saveAnswer(key: RequestKey, answer: Json): Promise<void>;
  begin(about: CommitHead): Save;
  /**
   * For what a job changes: from here on the job is over, if the transaction is saved. Call it before anything else. `false`: it
   * went to another process, or is over already. Then the transaction can only end.
   */
  endJob(job: JobInTry): Promise<boolean>;
  /** The places of those that are hidden or not there, also of those that are to be restored. */
  missing(named: readonly NamedRecord[]): Promise<readonly number[]>;
  /** Whether a token and this secret of it still count, for a job that began with them. */
  secretCounts(token: string, secret: string): Promise<boolean>;
  /** What a job starts that changes no record. */
  startJobs(jobs: readonly NewJob[], newId: () => string): Promise<void>;
}

export interface RecordStore {
  /** Runs `work` in one transaction, and again after a collision. What it throws undoes everything (rule 51). */
  attempt<T>(workspaceId: string, work: (attempt: Attempt) => Promise<T>, signal: AbortSignal): Promise<T>;
  /**
   * What was saved with this key. With `wait`, it first waits for somebody who is saving it: "busy" if that takes too long.
   * That is also the answer if a newer release of the app saved it.
   */
  answerOf(
    workspaceId: string,
    key: RequestKey,
    wait: boolean,
  ): Promise<{ readonly inputHash: string; readonly answer: Json } | "busy" | undefined>;
  /** Gives the places in `named` of those that are not there for their readers (rule 53). */
  missing(workspaceId: string, named: readonly NamedRecord[]): Promise<readonly number[]>;
  /** For a hook that runs before the transaction (rule 54). */
  read(workspaceId: string, readers: readonly Principal[], asker: Asker | undefined): ReadAccess;
  /** Before the transaction. */
  at<T>(workspaceId: string, work: (at: At) => Promise<T>): Promise<T>;
}
