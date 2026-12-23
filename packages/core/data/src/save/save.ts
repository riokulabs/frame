// What `actions` gets from this package to save records (RFC 24). Only the types stand here so far.
import type { Asker, Principal } from "@unpublished/access";
import type { ActionFailure, DataAccess, Json, ReadAccess, RecordValues, Ref, Seen } from "@unpublished/contracts";

/** The place in the database where something runs. `actions` only passes it on. */
export interface At {
  readonly workspaceId: string;
}

/** An error for whoever asked. It holds nothing that they may not know. */
export class DataError extends Error {
  readonly code: string;
  readonly fields: readonly string[];
  /** With `data.version_conflict` (rule 13). */
  readonly current: ActionFailure["current"];

  constructor(code: string, message: string, fields: readonly string[] = [], current?: ActionFailure["current"]) {
    super(message);
    this.code = code;
    this.fields = fields;
    this.current = current;
  }
}

/** The action or a hook, as the history names it (rule 34). */
export interface ChangePart {
  readonly name: string;
  readonly by: Asker;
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
  readonly cause: "request" | "job" | "import" | "command" | "migration";
  /** RFC 23 rule 36. */
  readonly caller: string;
  /** The person, also when an agent acts. */
  readonly member?: string;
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

export interface PartAccess {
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
}

/** A record that the input of an action names. */
export interface NamedRecord {
  /** Its whole name, as in `ctx.data`. */
  readonly collection: string;
  readonly id: string;
  /** Each of them has to be allowed to read it. */
  readonly readers: readonly Principal[];
}

/** One try of one action. */
export interface Save {
  /** Something is allowed only if each of `bearers` may do it. */
  part(part: ChangePart, bearers: readonly Principal[]): PartAccess;
  /** Step 9 of RFC 23. */
  load(named: readonly (NamedRecord & { readonly seen?: Seen })[]): Promise<void>;
  /** Only the records and fields that each reader may read, and never a secret. */
  changed(readers: readonly Principal[]): readonly Change[];
  /** Step 11 of RFC 23. */
  end(events: readonly Emitted[]): Promise<void>;
}

export interface RequestKey {
  readonly caller: string;
  readonly action: string;
  readonly key: string;
  /** The request has the cause `job`. Its key does not end after 24 hours, so that a job runs once (rule 52). */
  readonly ofJob: boolean;
}

export interface Attempt {
  /** For the roles of the caller, which are read again. */
  readonly at: At;
  claimKey(key: RequestKey, inputHash: string): Promise<"new" | "there" | "busy">;
  saveAnswer(key: RequestKey, answer: Json): Promise<void>;
  begin(about: CommitHead): Save;
}

export interface RecordStore {
  /** Runs `work` in one transaction, and again after a collision. What it throws undoes everything (rule 51). */
  attempt<T>(workspaceId: string, work: (attempt: Attempt) => Promise<T>, signal: AbortSignal): Promise<T>;
  answerOf(
    workspaceId: string,
    key: RequestKey,
  ): Promise<{ readonly inputHash: string; readonly answer: Json } | undefined>;
  /** Gives the places in `named` of those that are not there for their readers (rule 53). */
  missing(
    workspaceId: string,
    named: readonly (NamedRecord & { readonly deleted?: boolean })[],
  ): Promise<readonly number[]>;
  /** For a hook that runs before the transaction (rule 54). */
  read(workspaceId: string, readers: readonly Principal[]): ReadAccess;
  /** Before the transaction. */
  at<T>(workspaceId: string, work: (at: At) => Promise<T>): Promise<T>;
}
