// Compares what was confirmed to whoever asked with what the database has.
import type { StoredState } from "../support/lists.ts";
import type { TrialRequest } from "./requests.ts";

const isCreating = ({ kind }: TrialRequest) =>
  kind === "customer.create" || kind === "project.create" || kind === "invoice.create";
const confirmed = (requests: readonly TrialRequest[]) => requests.filter(({ outcome }) => outcome === "confirmed");

export function wrongNewRecords(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const created = confirmed(requests).filter(isCreating);
  const idOf = ({ last }: TrialRequest) => last?.record?.id ?? "";
  const byId = Map.groupBy(created, idOf);
  const records = [...stored.customers, ...stored.projects, ...stored.invoices];
  const there = Map.groupBy(records, ({ id }) => id);
  // Nobody hears the ID of such an invoice. Whether each is there once is a question of its own.
  const billed = new Set(requests.flatMap(({ kind, about }) => (kind === "invoice.billLater" && about ? about : [])));
  const isOfBill = (record: (typeof records)[number]) => "project" in record && billed.has(record.project);
  return [
    ...created.filter((one) => !there.has(idOf(one))).map((one) => `${one.kind} ${one.id}: ${idOf(one)} is not there`),
    ...[...byId].filter(([, all]) => all.length > 1).map(([id, all]) => `${all.map((one) => one.id)} all made ${id}`),
    ...[...there].filter(([, all]) => all.length > 1).map(([id]) => `${id} is there twice`),
    ...records
      .filter((record) => !byId.has(record.id) && !isOfBill(record))
      .map(
        (record) => `${record.id} is there, and nobody was told so: ${"name" in record ? record.name : record.project}`,
      ),
  ];
}

/** Which record a request made is seen by its name, because nobody heard of its ID. */
export function recordsOfRefused(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const refused = new Set(requests.filter(({ outcome }) => outcome === "refused").map(({ id }) => id));
  return [...stored.customers, ...stored.projects]
    .filter(({ name }) => refused.has(name))
    .map(({ id, name }) => `${name} was refused, and ${id} has its name`);
}

/** Whoever repeats a request hears the same status as everybody who had to ask only once. */
export function wrongRepeatedAnswers(requests: readonly TrialRequest[]): string[] {
  const usual = new Map(
    [...Map.groupBy(confirmed(requests), ({ kind }) => kind)].map(([kind, all]) => [
      kind,
      new Set(all.filter(({ attempts }) => attempts.length === 1).map(({ last }) => last?.status)),
    ]),
  );
  return repeatedRequests(requests).flatMap(({ id, kind, last }) => {
    const statuses = usual.get(kind) ?? new Set();
    return statuses.size === 0 || statuses.has(last?.status)
      ? []
      : [`${kind} ${id}: ${last?.status}, and others hear ${[...statuses]}`];
  });
}

/** Answers that name the record of somebody else. */
export function answersForOthers(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const names = new Map([...stored.customers, ...stored.projects].map(({ id, name }) => [id, name]));
  const projects = new Map(stored.invoices.map(({ id, project }) => [id, project]));
  // A name that was changed since says nothing about who made the record.
  const changed = new Set(requests.flatMap(({ kind, about }) => (kind === "customer.change" && about ? about : [])));
  return confirmed(requests).flatMap(({ id, kind, about, last }) => {
    const record = last?.record?.id ?? "";
    const isForCustomer = kind === "customer.create" || kind === "customer.change" || kind === "customer.read";
    const isNamed = (kind === "customer.create" && !changed.has(record)) || kind === "project.create";
    const isOther =
      (isForCustomer && about !== undefined && record !== about) ||
      (isNamed && names.has(record) && names.get(record) !== id) ||
      (kind === "invoice.create" && projects.has(record) && projects.get(record) !== about);
    return isOther ? [`${kind} ${id}: the answer has the record ${record}`] : [];
  });
}

export const repeatedRequests = (requests: readonly TrialRequest[]) =>
  confirmed(requests).filter(({ attempts }) => attempts.length > 1);

export const confirmedChanges = (requests: readonly TrialRequest[]) =>
  confirmed(requests).filter(
    ({ kind }) => kind === "customer.change" || kind === "invoice.send" || kind === "invoice.pay",
  );

export function wrongChanges(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const changes = Map.groupBy(confirmedChanges(requests), ({ about }) => about);
  const makers = new Map<string | undefined, string>();
  for (const { id, last } of confirmed(requests).filter(isCreating)) {
    const record = last?.record?.id;
    makers.set(record, makers.get(record) ?? id);
  }
  return [
    ...stored.customers.flatMap(({ id, name, version }) => {
      const maker = makers.get(id);
      const all = changes.get(id) ?? [];
      const expected = { name: all.at(-1)?.id ?? maker, version: 1 + all.length };
      return [
        ...(maker === undefined || (name === expected.name && version === expected.version)
          ? []
          : [`customer ${id} is ${name}, version ${version}, and not ${expected.name}, version ${expected.version}`]),
        ...all.flatMap((one, index) => {
          const answered = one.last?.record?.version;
          return answered === index + 2 ? [] : [`${one.id} heard of version ${answered}, and not of ${index + 2}`];
        }),
      ];
    }),
    ...stored.invoices.flatMap(({ id, status, version }) => {
      const steps = (changes.get(id) ?? []).map(({ kind }) => kind);
      const expected = steps.includes("invoice.pay") ? "paid" : steps.includes("invoice.send") ? "open" : "draft";
      return status === expected && version === 1 + steps.length
        ? []
        : [`invoice ${id} is ${status}, version ${version}, and not ${expected}, version ${1 + steps.length}`];
    }),
  ];
}

export interface CustomerRead {
  readonly id: string;
  readonly customer: string;
  readonly version: number | undefined;
  /** What had been confirmed when the read was sent. */
  readonly atLeast: number;
  /** What had been sent when the read was answered. */
  readonly atMost: number;
  /** Another server has confirmed the last change before it. */
  readonly isElsewhere: boolean;
}

export function customerReads(requests: readonly TrialRequest[]): readonly CustomerRead[] {
  const changes = Map.groupBy(
    requests.filter(({ kind }) => kind === "customer.change"),
    ({ about }) => about,
  );
  return confirmed(requests).flatMap(({ id, kind, about, attempts, last }) => {
    if (kind !== "customer.read" || about === undefined || last === undefined) {
      return [];
    }
    const sentAt = attempts.at(-1)?.sent.at ?? 0;
    const all = changes.get(about) ?? [];
    const before = all.filter((one) => one.outcome === "confirmed" && (one.last?.at ?? 0) <= sentAt);
    return [
      {
        id,
        customer: about,
        version: last.record?.version,
        atLeast: 1 + before.length,
        atMost: 1 + all.filter((one) => (one.attempts[0]?.sent.at ?? 0) <= last.at).length,
        isElsewhere: before.length > 0 && before.at(-1)?.last?.server !== last.server,
      },
    ];
  });
}

export const wrongReads = (reads: readonly CustomerRead[]) =>
  reads
    .filter(({ version, atLeast, atMost }) => version === undefined || version < atLeast || version > atMost)
    .map(
      ({ id, customer, version, atLeast, atMost }) =>
        `${id} read version ${version} of ${customer}, and it was between ${atLeast} and ${atMost}`,
    );

/** Each record has one entry for each of its versions, and nothing else has one. */
export function wrongHistory({ customers, projects, invoices, history }: StoredState): string[] {
  const entries = Map.groupBy(history, ({ record }) => record);
  const records = [...customers, ...projects, ...invoices];
  const known = new Set(records.map(({ id }) => id));
  return [
    ...records.flatMap(({ id, version }) => {
      const found = (entries.get(id) ?? []).map((entry) => entry.version).toSorted((a, b) => a - b);
      const isWhole = found.length === version && found.every((one, index) => one === index + 1);
      return isWhole ? [] : [`${id} has version ${version}, and its history has ${found.join(", ") || "nothing"}`];
    }),
    ...[...entries.keys()].filter((id) => !known.has(id)).map((id) => `${id} has a history, and is not there`),
  ];
}

export function wrongCounts({ customers, projects, invoices, countedByApp }: StoredState): string[] {
  const inDatabase = { customers: customers.length, projects: projects.length, invoices: invoices.length };
  return (["customers", "projects", "invoices"] as const)
    .filter((name) => inDatabase[name] !== countedByApp[name])
    .map((name) => `${name}: ${inDatabase[name]} in the database, ${countedByApp[name]} in the app`);
}
