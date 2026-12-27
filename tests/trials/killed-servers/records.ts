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

/** The first answer counts, so the same request has the same record and the same status in each of its answers. */
export function wrongRepeatedAnswers(requests: readonly TrialRequest[], stored: StoredState): string[] {
  const usual = new Map(
    [...Map.groupBy(confirmed(requests), ({ kind }) => kind)].map(([kind, all]) => [
      kind,
      new Set(all.filter(({ attempts }) => attempts.length === 1).map(({ last }) => last?.status)),
    ]),
  );
  const names = new Map([...stored.customers, ...stored.projects].map(({ id, name }) => [id, name]));
  const changed = new Set(requests.flatMap(({ kind, about }) => (kind === "customer.change" && about ? about : [])));
  return repeatedRequests(requests).flatMap((one) => {
    const { id, kind, about, last } = one;
    const statuses = usual.get(kind);
    const record = last?.record?.id;
    const problems: string[] = [];
    if (statuses !== undefined && statuses.size > 0 && !statuses.has(last?.status)) {
      problems.push(`${kind} ${id}: ${last?.status}, and others hear ${[...statuses]}`);
    }
    // A name that was changed since says nothing about who made the record.
    const isOther = record !== undefined && names.has(record) && !changed.has(record) && names.get(record) !== id;
    const isKnownByName = kind === "customer.create" || kind === "project.create";
    const isOwn = (kind === "customer.create" || kind === "customer.change") && about !== undefined;
    if ((isKnownByName && isOther) || (isOwn && record !== about)) {
      problems.push(`${kind} ${id}: the answer has the record ${record} of somebody else`);
    }
    return problems;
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
  /** Another server has confirmed the last change before it. */
  readonly isElsewhere: boolean;
}

export function readsAfterChanges(requests: readonly TrialRequest[]): readonly CustomerRead[] {
  const changes = Map.groupBy(
    confirmed(requests).filter(({ kind }) => kind === "customer.change"),
    ({ about }) => about,
  );
  return confirmed(requests).flatMap(({ id, kind, about, attempts, last }) => {
    const sentAt = attempts.at(-1)?.sent.at ?? 0;
    const before = (changes.get(about) ?? []).filter((one) => (one.last?.at ?? 0) <= sentAt);
    if (kind !== "customer.read" || about === undefined || before.length === 0) {
      return [];
    }
    return [
      {
        id,
        customer: about,
        version: last?.record?.version,
        atLeast: 1 + before.length,
        isElsewhere: before.at(-1)?.last?.server !== last?.server,
      },
    ];
  });
}

export const outdatedReads = (reads: readonly CustomerRead[]) =>
  reads
    .filter(({ version, atLeast }) => version === undefined || version < atLeast)
    .map(({ id, customer, version, atLeast }) => `${id} read version ${version} of ${customer}, after ${atLeast}`);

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
