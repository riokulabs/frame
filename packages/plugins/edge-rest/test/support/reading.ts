// A context whose `find` refuses what is not there, and that keeps what it was asked.
import assert from "node:assert/strict";
import type { DescribedCollection, DescribedField, EdgeContext, EdgeRequest, Failure } from "@unpublished/sdk";
import rest from "../../src/index.ts";

export const id = "0197f0c2-0000-7000-8000-000000000005";
const fieldOf = (type: DescribedField["type"], more: Partial<DescribedField> = {}): DescribedField => ({
  ...{ type, settings: {}, required: false, nullable: false, notEmpty: false },
  ...{ personal: false, compares: ["eq"], sorts: true, ...more },
});
const to = (collection: string, single = true) => ({ collection, single });
const collectionOf = (
  name: string,
  plural: string,
  relations: DescribedCollection["relations"],
  fields: DescribedCollection["fields"] = {},
): DescribedCollection => ({
  ...{ name, plural, owner: "app", relations },
  fields: { id: fieldOf("id"), number: fieldOf("integer"), ...fields },
});
/** `customer` is the one that is off in some tests. */
const collections = [
  collectionOf(
    "ticket",
    "tickets",
    {
      requester: to("customer"),
      lead: to("core.member"),
      "message.ticket": to("message", false),
      csat: to("customer"),
    },
    { status: fieldOf("state"), email: fieldOf("string", { personal: true }), "csat.score": fieldOf("integer") },
  ),
  collectionOf("message", "messages", { ticket: to("ticket"), author: to("customer") }),
  collectionOf("customer", "customers", {
    ...{ owner: to("core.member"), "ticket.requester": to("ticket", false), "message.author": to("message", false) },
  }),
  collectionOf("csat.answer", "answers", {}),
];
const inCore: Record<string, string> = { "ticket.lead": "ticket", "customer.owner": "customer" };

export class Refused extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super("find has refused");
    this.failure = failure;
  }
}
const refuse = (place: string, code = "input.invalid"): never => {
  throw new Refused({ code, message: `The question has a mistake: ${place}`, fields: [place] });
};

/** Refuses a relation that is not there, as `find` of the framework does: on three levels, and with its place. */
function checkRelations(question: Record<string, unknown>, from: string, place = "", level = 0): void {
  const relations = collections.find(({ name }) => name === from)?.relations;
  const targetOf = (name: string) => (relations ? relations[name]?.collection : inCore[name]);
  const { include, sort = [] } = question;
  for (const [at, entry] of (sort as unknown[]).entries()) {
    const [first = "", second] = String(entry).replace(/^-/, "").split(".");
    if (second !== undefined && entry !== "csat.score" && targetOf(first) === undefined) {
      refuse(`${place}sort[${at}]`);
    }
  }
  if (include === undefined) {
    return;
  }
  if (level === 3) {
    refuse(`${place}include`, "data.query_too_large");
  }
  if (typeof include !== "object" || include === null || Array.isArray(include)) {
    refuse(`${place}include`);
  }
  for (const [name, below] of Object.entries(include as Record<string, Record<string, unknown>>)) {
    const there = `${place}include${/^\w+$/.test(name) ? `.${name}` : `["${name}"]`}`;
    checkRelations(below, targetOf(name) ?? refuse(there), `${there}.`, level + 1);
  }
}

interface Sent {
  readonly body?: unknown;
  readonly text?: string;
  readonly type?: string;
  readonly query?: readonly (readonly [string, string])[];
  readonly off?: readonly string[];
  readonly page?: unknown;
  readonly throws?: Error;
}
export const page = { records: [{ id, version: 8, subject: "Door" }], more: false };

/** The context has nothing to write to a log with, so an edge that tries fails here. */
export async function read(at: string, sent: Sent = {}) {
  const [method = "", address = ""] = at.split(" ");
  const { text = sent.body === undefined ? "" : JSON.stringify(sent.body), type = "application/json" } = sent;
  const asked: Record<string, unknown>[] = [];
  const ctx = {
    described: { actions: [], collections, settings: { off: sent.off ?? [] } },
    find: async (question: Record<string, unknown>) => {
      asked.push(question);
      if (sent.throws !== undefined) {
        throw sent.throws;
      }
      if (question.limit === 0) {
        refuse("limit");
      }
      checkRelations(question, String(question.from));
      return sent.page ?? page;
    },
    get: async (collection: string, one: string, options: Record<string, unknown>) => {
      asked.push({ collection, id: one, ...options });
      if (sent.throws !== undefined) {
        throw sent.throws;
      }
      return ((sent.page ?? page) as typeof page).records[0];
    },
    history: async (collection: string, one: string, options: Record<string, unknown>) => {
      asked.push({ collection, id: one, ...options });
      if (sent.throws !== undefined) {
        throw sent.throws;
      }
      return sent.page;
    },
    linkTo: (parts: readonly string[], query: string) => `/w/acme/api/v1/${parts.join("/")}?${query}`,
    failureOf: (error: unknown) => (error instanceof Refused ? error.failure : undefined),
    failed: (failure: Failure) => ({ status: 499, headers: { "X-Failed": "yes" }, body: JSON.stringify(failure) }),
  };
  const request = {
    ...{ method, path: address.split("/").slice(1), query: sent.query ?? [], headers: { "content-type": type } },
    ...{
      bytes: async () => new TextEncoder().encode(text),
      json: async () => (text === "" ? refuse("Body", "request.invalid") : JSON.parse(text)),
    },
  };
  const answer = await rest.answer?.(ctx as unknown as EdgeContext, request as unknown as EdgeRequest);
  const { status, headers, body, route } = answer ?? assert.fail("rest has no answer");
  return { status, headers, body: JSON.parse(String(body)), route, asked };
}
export const json = { "Content-Type": "application/json" };
/** The code and the fields of a refusal, and how often `find` was asked. */
export async function refusal(at: string, sent: Sent = {}) {
  const { status, body, asked } = await read(at, sent);
  assert.equal(status, 499, JSON.stringify(sent));
  return [body.code, body.fields, asked.length];
}
