// Runs a route with `writes` in the transaction of its action. What its code returns is made into the answer there, so what
// cannot be sent is not saved. Whoever called gets the answer after that.
import type { ActionAnswer, ActionFailure, RouteFunction } from "@unpublished/actions";
import { placeholdersOf } from "./address.ts";
import { type RouteAnswer, RouteRefusal, routeAnswerFrom, UnsendableAnswer } from "./answer.ts";
import type { InputForm } from "./input.ts";
import type { KnownRoute } from "./read-route.ts";

/** The way to the action of a route, for whoever asks. */
export interface RouteChanges {
  /** Before anybody reads what was sent. */
  refusalFor(action: string): Promise<ActionFailure | undefined>;
  run(action: string, input: object, change: RouteFunction): Promise<ActionAnswer>;
  /** Whether the request has a repeat key, so that its answer is saved. */
  readonly isRepeatable: boolean;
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
  inputs: CheckedInputs,
): Promise<RouteAnswer> {
  let answer: RouteAnswer | undefined;
  let unsendable: { readonly error: unknown } | undefined;
  const names = {
    params: [...placeholdersOf(route.address.parts), ...fieldsOf(route.params)],
    query: fieldsOf(route.query.form),
    body: route.body && fieldsOf(route.body),
  };
  const change: RouteFunction = async (ctx, values) => {
    [answer, unsendable] = [undefined, undefined];
    const { data, use, now, run, later, emit, newId } = ctx;
    const given = {
      params: partOf(names.params, values),
      query: partOf(names.query, values),
      body: names.body && partOf(names.body, values),
    };
    const value = await route.handle(Object.freeze({ ...given, data, use, now, run, later, emit, newId }));
    try {
      const made = answerFrom(value);
      changes.check(made);
      answer = made;
      // Whoever hears "no" has to know that nothing has changed.
      if (made.status >= 400) {
        return { ok: false, code: saidNo, message: "" };
      }
      // A cookie can be a secret, such as a sign-in, and no secret is kept.
      const isKept = changes.isRepeatable && made.headers["set-cookie"] === undefined;
      return { ok: true, ...(isKept && { answer: JSON.stringify(made) }) };
    } catch (error) {
      unsendable = { error };
      return { ok: false, code: "system.unexpected", message: "" }; // Nobody hears this: the error itself is thrown below.
    }
  };
  const { params, query, body } = inputs;
  const ended = await changes.run(action, Object.assign({}, params, query, body), change);
  if (ended.ok && ended.repeated) {
    return JSON.parse(String(ended.output["answer"])); // This file wrote it.
  }
  if ((ended.ok || ended.code === saidNo) && answer !== undefined) {
    return answer;
  }
  throw unsendable === undefined
    ? new RouteRefusal(ended.ok ? { code: "system.unexpected" } : ended)
    : unsendable.error;
}

const fieldsOf = (form: InputForm = { fields: {} }): readonly string[] =>
  "fields" in form ? Object.keys(form.fields) : [];

/**
 * What belongs to one part of the request. The names are those of the route and not those that were sent: a before hook can
 * give a field that the caller left out. Each try gets the values anew, because code can change them.
 */
const partOf = (names: readonly string[], values: Readonly<Record<string, unknown>>): object =>
  Object.fromEntries(names.filter((name) => Object.hasOwn(values, name)).map((name) => [name, values[name]]));

function answerFrom(value: unknown): RouteAnswer {
  if (value instanceof Response) {
    const fix = "return a value, html, reply or redirect. Only these are known before the change is saved.";
    throw new UnsendableAnswer("changes records and returned a Response", fix);
  }
  return routeAnswerFrom(value);
}
