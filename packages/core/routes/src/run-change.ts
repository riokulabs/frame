// Runs a route with `writes` in the transaction of its action. What its code returns is made into the answer there, so what
// cannot be sent is not saved. Whoever called gets the answer after that.
import type { ActionAnswer, ActionFailure, RouteFunction } from "@unpublished/actions";
import type { Can, ReadAccess, ReadCollection } from "@unpublished/contracts";
import { placeholdersOf } from "./address.ts";
import {
  linkToWith,
  type RouteAnswer,
  type RouteLinks,
  RouteRefusal,
  routeAnswerFrom,
  UnsendableAnswer,
} from "./answer.ts";
import type { InputForm } from "./input.ts";
import type { KnownRoute } from "./read-route.ts";

/** The way to the action of a route, for whoever asks. */
export interface RouteChanges {
  /** Before anybody reads what was sent. */
  refusalFor(action: string): Promise<ActionFailure | undefined>;
  run(action: string, input: object, change: RouteFunction): Promise<ActionAnswer>;
  /** What an earlier request with the same repeat key has saved, without running anything. */
  savedFor(action: string, input: object): Promise<ActionAnswer | undefined>;
  /** Whether the request has a repeat key, so that its answer is saved. */
  readonly isRepeatable: boolean;
  /** Of an answer for a signed message, only the status is kept: that is long, and the rest could hold personal data. */
  readonly keepsStatusAlone?: boolean;
  /** In characters. The repeat of a longer answer hears that it is saved and not kept. Absent: any length. */
  readonly longestKept?: number;
  /** Throws for an answer that the server cannot send. */
  check(answer: RouteAnswer): void;
}
export interface CheckedInputs {
  readonly params: unknown;
  readonly query: unknown;
  readonly body: unknown;
}

/** Only between the code of a route and this file. No caller hears it. */
const saidNo = "route.said_no";

export async function runChange(
  route: KnownRoute,
  action: string,
  changes: RouteChanges,
  {
    load,
    links,
    ...inputs
  }: CheckedInputs & {
    readonly links: RouteLinks;
    /** Runs what the route loads, with the records of this try. */
    readonly load?: (records: ReadAccess, can: Can, params: unknown) => Promise<object>;
  },
): Promise<RouteAnswer> {
  let answer: RouteAnswer | undefined;
  let unsendable: { readonly error: unknown } | undefined;
  const names = {
    params: [...placeholdersOf(route.address.parts), ...fieldsOf(route.params)],
    query: fieldsOf(route.query.form),
    body: route.body && !isUnchecked(route) ? fieldsOf(route.body) : undefined,
  };
  const unchecked = isUnchecked(route) ? JSON.stringify(inputs.body) : undefined;
  const linkTo = linkToWith(links);
  const change: RouteFunction = async (ctx, values) => {
    [answer, unsendable] = [undefined, undefined];
    const { data, can, use, log, measure, now, run, later, emit, newId, round, divide } = ctx;
    const given = {
      params: partOf(names.params, values),
      query: partOf(names.query, values),
      // An unchecked one is made from its text, so each try gets it anew as well.
      body: unchecked === undefined ? names.body && partOf(names.body, values) : JSON.parse(unchecked),
    };
    const records = data as unknown as Readonly<Record<string, ReadCollection>>;
    const loaded = await load?.(((name: string) => records[name]) as ReadAccess, can, given.params);
    const value = await route.handle(
      Object.freeze({
        ...given,
        data,
        can,
        use,
        log,
        measure,
        now,
        run,
        later,
        emit,
        newId,
        linkTo,
        round,
        divide,
        ...loaded,
      }),
    );
    try {
      const made = answerFrom(value, links.before);
      changes.check(made);
      answer = made;
      // Whoever hears "no" has to know that nothing has changed.
      if (made.status >= 400) {
        return { ok: false, code: saidNo, message: "" };
      }
      const kept = changes.isRepeatable ? keptOf(made, changes) : undefined;
      return { ok: true, ...(kept !== undefined && { answer: kept }) };
    } catch (error) {
      unsendable = { error };
      return { ok: false, code: "system.unexpected", message: "" }; // Nobody hears this: the error itself is thrown below.
    }
  };
  const ended = await changes.run(action, inputOf(route, inputs), change);
  if (ended.ok && ended.repeated) {
    return answerOfRepeat(ended);
  }
  if ((ended.ok || ended.code === saidNo) && answer !== undefined) {
    return answer;
  }
  throw unsendable === undefined
    ? new RouteRefusal(ended.ok ? { code: "system.unexpected" } : ended)
    : unsendable.error;
}

/** Nothing with a cookie: it can be a secret, such as a sign-in, and no secret is kept. */
function keptOf(
  answer: RouteAnswer,
  { keepsStatusAlone, longestKept = Number.POSITIVE_INFINITY }: RouteChanges,
): string | undefined {
  if (keepsStatusAlone) {
    return JSON.stringify({ status: answer.status, headers: {} });
  }
  const text = answer.headers["set-cookie"] === undefined ? JSON.stringify(answer) : undefined;
  return text !== undefined && text.length <= longestKept ? text : undefined;
}

/**
 * For a repeat of a request that is saved or still runs: what it gets, without running anything. Nothing for every other
 * request, also if it could not run at all.
 */
export async function savedChange(
  route: KnownRoute,
  action: string,
  changes: RouteChanges,
  inputs: CheckedInputs,
): Promise<RouteAnswer | RouteRefusal | undefined> {
  const ended = await changes.savedFor(action, inputOf(route, inputs));
  if (ended?.ok) {
    return answerOfRepeat(ended);
  }
  const isThere = ended?.code === "request.in_progress" || ended?.code === "request.replay_unavailable";
  return isThere ? new RouteRefusal(ended) : undefined;
}

const isUnchecked = ({ body }: KnownRoute): boolean =>
  body !== undefined && "schema" in body && body.isUnchecked === true;

/**
 * A body that nobody checks is not in it: the types of an action have limits, such as the length of a text. They would refuse
 * a message that is signed and right.
 */
const inputOf = (route: KnownRoute, { params, query, body }: CheckedInputs): object =>
  Object.assign({}, params, query, isUnchecked(route) ? {} : body);
/** This file wrote it. */
const answerOfRepeat = ({ output }: Extract<ActionAnswer, { readonly ok: true }>): RouteAnswer =>
  JSON.parse(String(output["answer"]));

const fieldsOf = (form: InputForm = { fields: {} }): readonly string[] =>
  "fields" in form ? Object.keys(form.fields) : [];

/**
 * What belongs to one part of the request. The names are those of the route and not those that were sent: a before hook can
 * give a field that the caller left out. Each try gets the values anew, because code can change them.
 */
const partOf = (names: readonly string[], values: Readonly<Record<string, unknown>>): object =>
  Object.fromEntries(names.filter((name) => Object.hasOwn(values, name)).map((name) => [name, values[name]]));

function answerFrom(value: unknown, before: string): RouteAnswer {
  if (value instanceof Response) {
    const fix = "return a value, html, reply or redirect. Only these are known before the change is saved.";
    throw new UnsendableAnswer("changes records and returned a Response", fix);
  }
  return routeAnswerFrom(value, before);
}
