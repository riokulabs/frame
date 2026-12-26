// Two versions of what an app offers: the accepted one, and the same with one thing changed (RFC 37 rule 36).
import type { CatalogAction, CatalogField, DescribedCollection, DescribedField } from "@unpublished/contracts";
import { breaksOf, type Contract } from "../../src/api/api.ts";

export const field = (
  type: CatalogField["type"],
  settings: object = {},
  rest: Partial<CatalogField> = {},
): CatalogField => ({
  ...{ type, settings: settings as CatalogField["settings"], required: false, nullable: true, notEmpty: false },
  ...rest,
});
export const always = { required: true, nullable: false };
export const inRecord = (one: CatalogField, rest: Partial<DescribedField> = {}): DescribedField => ({
  ...{ ...one, personal: false, compares: ["isEmpty", "eq"], sorts: true },
  ...rest,
});
export const close: CatalogAction = {
  ...{
    kind: "action",
    name: "ticket.close",
    owner: "app",
    source: "transition",
    version: 1,
    summary: "Close a ticket",
  },
  input: {
    id: field("id", { collection: "ticket", target: true }, always),
    reason: field("string", { max: 200 }),
    size: field("integer", { min: 1, max: 5 }),
    price: field("decimal", { precision: 6, scale: 2 }),
    priority: field("enum", { options: ["low", "high"] }),
    customer: field("id", { collection: "customer" }),
    photo: field("file", { kinds: ["png", "pdf"], maxSize: 10, many: false }),
  },
  output: {
    id: field("id", { collection: "ticket" }, always),
    priority: field("enum", { options: ["low", "high"] }, always),
    note: field("text"),
    status: field("state", { field: "ticket.status", states: ["open", "closed"] }, always),
  },
  ...{ target: "id", takesVersion: true, systemWorkspaceOnly: false, writes: ["ticket.status"], creates: [] },
  ...{
    changes: [],
    deletes: [],
    restores: [],
    rounds: {},
    calls: [],
    emits: [],
    permissions: ["ticket.close"],
    risk: "low",
  },
};
export const hidden: CatalogAction = { ...close, name: "ticket.archive" };
export const survey: CatalogAction = { ...close, name: "csat.survey.send", owner: "csat" };
export const ticket: DescribedCollection = {
  ...{ name: "ticket", owner: "app", plural: "tickets" },
  fields: {
    subject: inRecord(field("string", { max: 200 }, always)),
    priority: inRecord(field("enum", { options: ["low", "high"] })),
    fee: inRecord(field("money"), { sorts: false }),
    status: inRecord(field("state", { field: "ticket.status", states: ["open", "closed"] }, always)),
    csat_score: inRecord(field("integer")),
  },
  relations: { customer: { collection: "customer", single: true } },
};
export const customer: DescribedCollection = { ...ticket, name: "customer", plural: "customers" };
export const accepted: Contract = {
  form: 1,
  actions: [close, hidden, survey],
  collections: [ticket, customer],
  offers: { rest: ["ticket.close", "ticket.read", "csat.survey.send"], mcp: ["ticket.close"] },
};

export const withStates = (...states: string[]) => ({ settings: { field: "ticket.status", states } });
export const messages = (found: Contract, from = accepted) => breaksOf(from, found).map(({ message }) => message);
/** The same app, with one thing changed in the action, in one of its fields or in one of the record. */
export const withAction = (change: Partial<CatalogAction>): Contract => ({
  ...accepted,
  actions: [{ ...close, ...change }, hidden, survey],
});
export const withInput = (name: string, change: Partial<CatalogField>) =>
  withAction({ input: { ...close.input, [name]: { ...(close.input[name] ?? field("text")), ...change } } });
export const withOutput = (name: string, change: Partial<CatalogField>) =>
  withAction({ output: { ...close.output, [name]: { ...(close.output[name] ?? field("text")), ...change } } });
export const withTicket = (change: Partial<DescribedCollection>): Contract => ({
  ...accepted,
  collections: [{ ...ticket, ...change }, customer],
});
export const withField = (name: string, change: Partial<DescribedField>) =>
  withTicket({
    fields: { ...ticket.fields, [name]: { ...(ticket.fields[name] ?? inRecord(field("text"))), ...change } },
  });
export const without = <T>(all: Readonly<Record<string, T>>, name: string) =>
  Object.fromEntries(Object.entries(all).filter(([key]) => key !== name));
