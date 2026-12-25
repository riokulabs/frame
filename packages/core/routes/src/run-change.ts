// Runs a route with `writes` in the transaction of its action. What its code returns is made into the answer there, so what
// cannot be sent is not saved. Whoever called gets the answer after that.
import type { ActionAnswer, ActionFailure, RouteFunction } from "@unpublished/actions";
import { type RouteAnswer, RouteRefusal, routeAnswerFrom, UnsendableAnswer } from "./answer.ts";
import type { KnownRoute } from "./read-route.ts";

/** The way to the action of a route, for whoever asks. */
export interface RouteChanges {
  /** Before anybody reads what was sent. */
  refusalFor(action: string): Promise<ActionFailure | undefined>;
  run(action: string, input: object, change: RouteFunction): Promise<ActionAnswer>;
}
export interface CheckedInputs {
  readonly params: unknown;
  readonly query: unknown;
  readonly body: unknown;
}

export async function runChange(
  route: KnownRoute,
  action: string,
  changes: RouteChanges,
  inputs: CheckedInputs,
): Promise<RouteAnswer> {
  let answer: RouteAnswer | undefined;
  let unsendable: UnsendableAnswer | undefined;
  /** Each try gets the values anew, because code can change them. */
  const partOf = (part: unknown, values: Readonly<Record<string, unknown>>) =>
    part === undefined ? undefined : Object.fromEntries(Object.keys(Object(part)).map((name) => [name, values[name]]));
  const change: RouteFunction = async (ctx, values) => {
    [answer, unsendable] = [undefined, undefined];
    const { params, query, body } = inputs;
    const { data, now, run, later, newId } = ctx;
    const given = { params: partOf(params, values), query: partOf(query, values), body: partOf(body, values) };
    const value = await route.handle(Object.freeze({ ...given, data, now, run, later, newId }));
    try {
      answer = answerFrom(value);
      return undefined;
    } catch (error) {
      if (!(error instanceof UnsendableAnswer)) {
        throw error;
      }
      unsendable = error;
      return { ok: false, code: "system.unexpected", message: "" }; // Nobody hears this: the error itself is thrown below.
    }
  };
  const { params, query, body } = inputs;
  const ended = await changes.run(action, Object.assign({}, params, query, body), change);
  if (ended.ok && answer !== undefined) {
    return answer;
  }
  throw unsendable ?? new RouteRefusal(ended.ok ? { code: "system.unexpected" } : ended);
}

function answerFrom(value: unknown): RouteAnswer {
  if (value instanceof Response) {
    const fix = "return a value, html, reply or redirect. Only these are known before the change is saved.";
    throw new UnsendableAnswer("changes records and returned a Response", fix);
  }
  return routeAnswerFrom(value);
}
