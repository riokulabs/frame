// How a request becomes a question, and its page an answer (RFC 37 rules 22 to 26).
import type {
  DescribedCollection,
  EdgeAnswer,
  EdgeContext,
  EdgeRequest,
  Failure,
  FoundRecord,
  Page,
} from "@unpublished/sdk";
import { partsOf } from "./address.ts";
import { readBody } from "./body.ts";
import { withoutClosed } from "./closed.ts";
import { nextQuery, simpleQuestion } from "./simple-question.ts";

type Values = Readonly<Record<string, unknown>>;
type IsClosed = (collection: string) => boolean;
type Outcome = { readonly ok: true; readonly page: Page } | { readonly ok: false; readonly failure: Failure };

const json = { "Content-Type": "application/json" };

/** What has no code for the caller is thrown on. */
async function find(ctx: EdgeContext, isClosed: IsClosed, from: string, asked: Values): Promise<Outcome> {
  const { question, restore } = withoutClosed(ctx.described, isClosed, { from, question: asked });
  try {
    return { ok: true, page: await ctx.find({ ...question, from }) };
  } catch (error) {
    const failure = ctx.failureOf(error);
    if (failure === undefined) {
      throw error;
    }
    return { ok: false, failure: restore(failure) };
  }
}

/**
 * What is wrong in an address names fields and says what they take. That is only for whoever may read here, and `find`
 * says first who may not (RFC 27 rule 11). No question has a limit of 0, so nothing is read for this.
 */
async function wrongAddress(ctx: EdgeContext, from: string, failure: Failure): Promise<EdgeAnswer> {
  const outcome = await find(ctx, () => false, from, { limit: 0 });
  return ctx.failed(outcome.ok || outcome.failure.code === "input.invalid" ? failure : outcome.failure);
}

/** A simple question, in the address. */
export async function readList(
  ctx: EdgeContext,
  { query }: EdgeRequest,
  collection: DescribedCollection,
  isClosed: IsClosed,
): Promise<EdgeAnswer> {
  const asked = simpleQuestion(collection, query);
  if (!asked.ok) {
    return wrongAddress(ctx, collection.name, asked.failure);
  }
  const outcome = await find(ctx, isClosed, collection.name, { ...asked.question });
  if (!outcome.ok) {
    return ctx.failed(asked.asInAddress(outcome.failure));
  }
  const { page } = outcome;
  const link =
    page.next === undefined
      ? {}
      : { Link: `<${ctx.linkTo(partsOf(collection), nextQuery(query, page.next))}>; rel="next"` };
  return { status: 200, headers: { ...json, ...link }, body: JSON.stringify(page) };
}

/** Any question, as a document. Its next page is asked for with `next` in the document, so there is no link. */
export async function readDocument(
  ctx: EdgeContext,
  request: EdgeRequest,
  collection: DescribedCollection,
  isClosed: IsClosed,
): Promise<EdgeAnswer> {
  if (request.query.length > 0) {
    const message =
      "A question as a document takes nothing behind the ? of its address. Everything stands in the body.";
    return ctx.failed({ code: "request.invalid", message });
  }
  const body = await readBody(ctx, request, "a question");
  if (!body.ok) {
    return ctx.failed(body.failure);
  }
  if (Object.hasOwn(body.value, "from")) {
    const message = 'from: the address says which collection is asked. Leave "from" out.';
    return ctx.failed({ code: "input.invalid", message, fields: ["from"] });
  }
  const outcome = await find(ctx, isClosed, collection.name, body.value);
  return outcome.ok ? { status: 200, headers: json, body: JSON.stringify(outcome.page) } : ctx.failed(outcome.failure);
}

const ofOne = ["select", "strong"];

/** The record itself. There is none and nobody may see it: both are the same. */
export async function readOne(
  ctx: EdgeContext,
  { query }: EdgeRequest,
  collection: DescribedCollection,
  id: string,
): Promise<EdgeAnswer> {
  const other = query.map(([name]) => name.slice(0, 100)).filter((name) => !ofOne.includes(name));
  if (other.length > 0) {
    const message = `One record takes only ${ofOne.join(" and ")} behind the ? of its address.`;
    return ctx.failed({ code: "request.invalid", message, fields: [...new Set(other)].slice(0, 20) });
  }
  const asked = simpleQuestion(collection, query);
  if (!asked.ok) {
    return wrongAddress(ctx, collection.name, asked.failure);
  }
  const { from: _, ...options } = asked.question;
  let record: FoundRecord | undefined;
  try {
    record = await ctx.get(collection.name, id, options);
  } catch (error) {
    const failure = ctx.failureOf(error);
    if (failure === undefined) {
      throw error;
    }
    return ctx.failed(asked.asInAddress(failure));
  }
  return record === undefined
    ? ctx.failed({ code: "data.not_found" })
    : { status: 200, headers: { ...json, ETag: `"${record.version}"` }, body: JSON.stringify(record) };
}
