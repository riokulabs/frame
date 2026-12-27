// What the senders were told about each record, kept small for the whole day, and compared with the database at the end.
import type { HistoryEntry, RequestKind, StoredState } from "../support/lists.ts";
import type { Rows } from "./rows.ts";

export type RecordType = "customer" | "project" | "invoice";
export interface StoredEntry {
  readonly type: RecordType;
  readonly id: string;
  readonly version: number;
  readonly company?: string;
  /** Of a customer or a project. */
  readonly name?: string;
  /** Of an invoice. */
  readonly project?: string;
  readonly status?: string;
}
export type AppCounts = StoredState["countedByApp"];

/** One confirmed change. */
export interface ConfirmedChange {
  readonly request: string;
  readonly version: number;
  readonly at: number;
  readonly server: string;
  readonly member?: string | undefined;
}

const none: readonly undefined[] = [];
/** A copy that has room for nothing else. A list that grows by itself takes ten times as much, for a million records. */
const withOne = (list: readonly (string | undefined)[], index: number, value: string | undefined) =>
  Array.from({ length: Math.max(list.length, index + 1) }, (_, at) => (at === index ? value : list[at]));

class KnownRecord {
  /** The request that made each version, from 1 on. Undefined, if nobody confirmed it. */
  requests: readonly (string | undefined)[] = none;
  members: readonly (string | undefined)[] = none;
  type: RecordType | undefined;
  company: string | undefined;
  /** Of an invoice. */
  project: string | undefined;
  /** The highest that somebody was told. */
  version = 0;
  lastServer = "";
  /** Changes that were sent, whatever became of them. */
  sent = 0;
  storedVersion = 0;
  inHistory = 0;
  madeAt = 0;
}

const steps: Partial<Record<RequestKind, { readonly version: number; readonly status: string }>> = {
  "invoice.send": { version: 2, status: "open" },
  "invoice.pay": { version: 3, status: "paid" },
};
/** An invoice is sent and paid once, so the step says which version it makes. */
export const versionOfStep = (kind: RequestKind): number | undefined => steps[kind]?.version;
const statuses = ["draft", "draft", "open", "paid"];

export class KnownRecords {
  readonly #rows: Rows;
  readonly #all = new Map<string, KnownRecord>();
  /** Each member and company once, because a text from a list is a new one each time. */
  readonly #names = new Map<string, string>();
  readonly #refused = new Map<string, number>();
  /** Those who heard that somebody else had changed the version before them. */
  readonly #tooLate: { readonly request: string; readonly record: string; readonly version: number; at: number }[] = [];
  /** The invoices of a project that a job was to bill. Nobody hears the ID of such an invoice. */
  readonly #bills = new Map<string, { readonly request: string; readonly at: number; count: number }>();
  readonly #stored = { customer: 0, project: 0, invoice: 0 };

  constructor(rows: Rows) {
    this.#rows = rows;
  }

  made(id: string, type: RecordType, change: ConfirmedChange, more: { company?: string; project?: string }): void {
    const record = this.#of(id);
    const before = record.requests[1];
    if (before !== undefined) {
      this.#rows.wrong("each new record is there once", change.at, `${before} and ${change.request} both made ${id}`);
      return;
    }
    record.type = type;
    record.company = this.#once(more.company);
    record.project = more.project;
    record.madeAt = change.at;
    this.#keep(record, change);
  }

  changed(id: string, change: ConfirmedChange): void {
    const record = this.#of(id);
    const { request, version, at } = change;
    this.#rows.checked("each confirmed change is there once");
    const before = record.requests[version];
    if (before !== undefined) {
      const what = `${before} and ${request} both made version ${version} of ${id}`;
      this.#rows.wrong("of several who change one version, one hears yes", at, what);
      return;
    }
    this.#keep(record, change);
  }

  sentChange(id: string): void {
    this.#of(id).sent += 1;
  }

  /** What somebody who reads it now has to see at least, and which server confirmed that. */
  seenNow(id: string): { readonly atLeast: number; readonly server: string } {
    const { version, lastServer } = this.#of(id);
    return { atLeast: Math.max(1, version), server: version > 1 ? lastServer : "" };
  }

  /** Nobody can have seen a later version. */
  mostNow = (id: string): number => 1 + this.#of(id).sent;

  refused(request: string, at: number): void {
    this.#refused.set(request, at);
  }

  tooLate(request: string, record: string, version: number, at: number): void {
    this.#tooLate.push({ request, record, version, at });
  }

  billed(project: string, request: string, at: number): void {
    this.#bills.set(project, { request, at, count: 0 });
  }

  /** Compares the database with it. `history` is sorted by the record and the version. */
  compare(stored: Iterable<StoredEntry>, history: Iterable<HistoryEntry>, app: AppCounts, endedAt: number): void {
    for (const entry of stored) {
      this.#compareStored(entry, endedAt);
    }
    for (const entry of history) {
      this.#compareHistory(entry);
    }
    this.#compareRest(endedAt);
    for (const { request, record, version, at } of this.#tooLate) {
      const other = this.#all.get(record)?.requests[version];
      this.#rows.checked("of several who change one version, one hears yes");
      if (other === undefined || other === request) {
        const what = `${request} heard that somebody else had changed ${record}, and nobody made version ${version}`;
        this.#rows.wrong("of several who change one version, one hears yes", at, what);
      }
    }
    for (const { request, at, count } of this.#bills.values()) {
      this.#rows.checked("each bill is written once");
      if (count !== 1) {
        this.#rows.wrong("each bill is written once", at, `${request}: ${count} invoices`);
      }
    }
    for (const [type, shown] of [
      ["customer", app.customers],
      ["project", app.projects],
      ["invoice", app.invoices],
    ] as const) {
      this.#rows.checked("the app shows as many records as the database has", this.#stored[type]);
      if (this.#stored[type] !== shown) {
        const what = `${type}: ${this.#stored[type]} in the database, ${shown} in the app`;
        this.#rows.wrong("the app shows as many records as the database has", endedAt, what);
      }
    }
  }

  #keep(record: KnownRecord, { request, version, server, member }: ConfirmedChange): void {
    record.requests = withOne(record.requests, version, request);
    if (member !== undefined) {
      record.members = withOne(record.members, version, this.#once(member));
    }
    if (version >= record.version) {
      record.version = version;
      record.lastServer = server;
    }
  }

  #compareStored(entry: StoredEntry, endedAt: number): void {
    const { type, id, version } = entry;
    const record = this.#of(id);
    this.#stored[type] += 1;
    this.#rows.checked("each new record is there once");
    if (record.storedVersion > 0) {
      this.#rows.wrong("each new record is there once", record.madeAt || endedAt, `${id} is there twice`);
      return;
    }
    record.storedVersion = version;
    if (record.requests[1] === undefined) {
      this.#compareUntold(entry, endedAt);
    } else {
      this.#compareTold(entry, record);
    }
  }

  /** Nobody heard the ID of this one. That is right only for the invoice that a job has made. */
  #compareUntold({ type, id, name = "", project = "" }: StoredEntry, endedAt: number): void {
    const bill = type === "invoice" ? this.#bills.get(project) : undefined;
    if (bill !== undefined) {
      bill.count += 1;
      return;
    }
    const refusedAt = this.#refused.get(name);
    const what = `${id} is there, and nobody was told so: ${name || project}`;
    this.#rows.wrong("each new record is there once", refusedAt ?? endedAt, what);
    if (refusedAt !== undefined) {
      this.#rows.wrong("a refused request saves nothing", refusedAt, `${name} was refused, and ${id} has its name`);
    }
  }

  #compareTold({ type, id, version, name, project, status, company }: StoredEntry, record: KnownRecord): void {
    const last = record.requests[record.version];
    const hasContent = type === "invoice" ? project === record.project && status === statuses[version] : name === last;
    const confirmed = record.requests.filter((one) => one !== undefined).length;
    if (!hasContent || version !== record.version || version !== confirmed) {
      const what = `${type} ${id} is ${name ?? status}, version ${version}. ${last} was told version ${record.version}`;
      this.#rows.wrong("each confirmed change is there once", record.madeAt, what);
    }
    if (company !== record.company) {
      const what = `${id} was made in ${record.company}, and stands in ${company}`;
      this.#rows.wrong("nobody sees another company", record.madeAt, what);
    }
  }

  #compareHistory({ record: id, version, at, by }: HistoryEntry): void {
    const row = "the history has each change once, and who made it";
    const record = this.#all.get(id);
    this.#rows.checked(row);
    if (record === undefined || record.storedVersion === 0) {
      this.#rows.wrong(row, at, `${id} has a history, and is not there`);
      return;
    }
    if (version !== record.inHistory + 1) {
      this.#rows.wrong(row, at, `${id} has version ${version} in its history after version ${record.inHistory}`);
    }
    record.inHistory = version;
    const member = record.members[version];
    if (member !== undefined && by !== member) {
      this.#rows.wrong(row, at, `version ${version} of ${id} was made by ${member}, and its history says ${by}`);
    }
  }

  #compareRest(endedAt: number): void {
    for (const [id, { requests, storedVersion, inHistory, madeAt }] of this.#all) {
      if (requests.length > 0 && storedVersion === 0) {
        this.#rows.wrong("each new record is there once", madeAt || endedAt, `${requests[1]}: ${id} is not there`);
      } else if (inHistory !== storedVersion) {
        const what = `${id} has version ${storedVersion}, and its history ends with ${inHistory}`;
        this.#rows.wrong("the history has each change once, and who made it", madeAt || endedAt, what);
      }
    }
  }

  #of(id: string): KnownRecord {
    const known = this.#all.get(id);
    if (known !== undefined) {
      return known;
    }
    const record = new KnownRecord();
    this.#all.set(id, record);
    return record;
  }

  #once(name: string | undefined): string | undefined {
    if (name === undefined) {
      return undefined;
    }
    const known = this.#names.get(name);
    if (known === undefined) {
      this.#names.set(name, name);
    }
    return known ?? name;
  }
}
