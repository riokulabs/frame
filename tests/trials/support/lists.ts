// The lists that a trial writes while it runs, and what it reads from the database at the end. One entry for each line, as JSON.
// All times are in milliseconds since 1970, by the clock of the one computer that everything runs on.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What a search answers is not compared with anything, only that it is answered. */
export const requestKinds = [
  "customer.read",
  "customer.search",
  "customer.create",
  "customer.change",
  "project.create",
  "invoice.create",
  "invoice.send",
  "invoice.pay",
  "invoice.billLater",
] as const;
export type RequestKind = (typeof requestKinds)[number];

/** Written before a request goes out. Every record of the trial is made by such a request, also those that are there first. */
export interface SentEntry {
  readonly event: "sent";
  readonly at: number;
  /** The same for each attempt. It is the name of a customer or project that is made, and the new name in a change. */
  readonly request: string;
  /**
   * From 1. After an attempt without an answer, the sender waits for at least a second. Otherwise nobody can say by the time in the
   * history which of the two was saved.
   */
  readonly attempt: number;
  readonly kind: RequestKind;
  /**
   * The record that it is about: the customer of a read or change, the project of an invoice or bill, the invoice that is sent
   * or paid. For a new customer, the ID that the sender chose, if it did.
   */
  readonly about?: string;
  /** Sent on purpose with something wrong in it, or by somebody who may not do it. */
  readonly expectsRefusal?: true;
  /** In which company, and who asks. Absent in a trial with one company and one person. */
  readonly company?: string;
  readonly member?: string;
  /** Several change the same record from this version at once. One hears yes, and the others that it has changed. */
  readonly from?: number;
}
export interface EndedEntry {
  readonly event: "ended";
  readonly at: number;
  readonly request: string;
  readonly attempt: number;
  /** The one that it was given to. */
  readonly server: string;
  /** Absent: no answer, or one that broke off. */
  readonly status?: number;
  /** The code of an error. */
  readonly code?: string;
  /** What the answer says about the record. */
  readonly record?: { readonly id: string; readonly version?: number };
  /** Every company whose name stands in the answer. Each record has the name of its company in its text. */
  readonly companies?: readonly string[];
}
/** The app asked for a letter to be sent. Written when the request for it arrives, before it is answered. */
export interface LetterEntry {
  readonly at: number;
  /** The one that sent it, by its address. */
  readonly server: string;
  /** The key that the app sent along, which is the ID of its job. */
  readonly job: string;
  readonly invoice: string;
}
export type ServerEntry =
  /** "killed" is written before the signal goes out, and "ready" when the server says that it wants requests again. */
  | { readonly event: "killed" | "ready"; readonly at: number; readonly server: string }
  /** What the database still has of the process that was killed, 60 seconds later, and not of the one that has taken its place. */
  | {
      readonly event: "inspected";
      readonly at: number;
      readonly server: string;
      readonly connections: number;
      readonly transactions: number;
      readonly locks: number;
    }
  /** A job that writes a bill has begun. */
  | {
      readonly event: "job started";
      readonly at: number;
      readonly server: string;
      readonly job: string;
      readonly project: string;
    }
  /** Each entry with the code of an error in the log of a server, of whatever level, such as the failed try of a job. */
  | { readonly event: "error"; readonly at: number; readonly server: string; readonly code: string };

export const faultKinds = [
  "killed",
  "replaced",
  "standing still",
  "connection cut",
  "connection cut while saving",
  "database killed",
  "database away",
  "silent network",
  "slow network",
  "disk full",
] as const;
export type FaultKind = (typeof faultKinds)[number];
/** Something that the trial has broken on purpose. Written when it is over. A killed server stands in the list of the servers. */
export interface FaultEntry {
  readonly kind: Exclude<FaultKind, "killed">;
  readonly at: number;
  /** From then on nothing is broken any more. The servers may still need a moment to notice. */
  readonly until: number;
  /** Those that it hits. What hits the database hits all of them. */
  readonly servers: readonly string[];
  /** What was going on in that moment, for whoever looks for a reason. */
  readonly about?: string;
}

interface StoredRecord {
  readonly id: string;
  readonly version: number;
  /** The company whose name stands in its text. */
  readonly company?: string;
}
export interface HistoryEntry {
  readonly record: string;
  readonly version: number;
  readonly at: number;
  /** The member who made the change. Absent if it was a job. */
  readonly by?: string;
}
/** Read with SQL when all servers have stopped. */
export interface StoredState {
  readonly customers: readonly (StoredRecord & { readonly name: string })[];
  readonly projects: readonly (StoredRecord & { readonly name: string })[];
  readonly invoices: readonly (StoredRecord & { readonly project: string; readonly status: string })[];
  /** Each change of a record that the history has. */
  readonly history: readonly HistoryEntry[];
  /** Each job that still has a row, whatever its state is. */
  readonly jobs: readonly {
    readonly id: string;
    readonly name: string;
    readonly state: string;
    readonly code?: string;
  }[];
  /** How many there are for somebody who asks the app and may see all. */
  readonly countedByApp: { readonly customers: number; readonly projects: number; readonly invoices: number };
}

export interface TrialLists {
  readonly requests: readonly (SentEntry | EndedEntry)[];
  readonly letters: readonly LetterEntry[];
  readonly servers: readonly ServerEntry[];
  readonly stored: StoredState;
}

export const listFiles = {
  requests: "requests.jsonl",
  letters: "letters.jsonl",
  servers: "servers.jsonl",
  stored: "stored.json",
} as const;

export function readLists(folder: string): TrialLists {
  return {
    requests: readEntries(folder, listFiles.requests),
    letters: readEntries(folder, listFiles.letters),
    servers: readEntries(folder, listFiles.servers),
    stored: JSON.parse(readFileSync(join(folder, listFiles.stored), "utf8")),
  };
}

/** A last line without its end was not written whole, so the list cannot be trusted. */
function readEntries<Entry>(folder: string, file: string): Entry[] {
  const text = readFileSync(join(folder, file), "utf8");
  if (text !== "" && !text.endsWith("\n")) {
    throw new Error(`${file}: the last line is not complete. Close the list before it is read.`);
  }
  return text
    .split("\n")
    .slice(0, -1)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`${file}, line ${index + 1}: this is no JSON.`, { cause: error });
      }
    });
}
