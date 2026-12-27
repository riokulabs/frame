// Lets a route of the app answer one request that passed the checks.
import type { EdgeAnswer, Failure } from "@unpublished/contracts";
import { checkAnswer, type Exchange, isStream, problemOf, type WhyRefused, withReason } from "../answer/answer.ts";
import type { PassedToRoute, RouteOutcome, RouteRequest } from "../checks/checks.ts";
import { BodyError, type BodyLimits, bodyOf } from "../request/request.ts";
import { isGone } from "./call-edge.ts";
import type { RunningRequest } from "./running-requests.ts";

interface RouteOptions {
  readonly limits: BodyLimits;
  readonly signInCookies: readonly string[];
  readonly senderOf: (exchange: Exchange) => string;
  readonly whyRefused?: WhyRefused | undefined;
  readonly mayStream?: (() => boolean) | undefined;
}

export async function callRoute<Asker>(
  passed: PassedToRoute<Asker>,
  running: RunningRequest,
  options: RouteOptions,
): Promise<void> {
  const { call, member, headers: added } = passed;
  const { signInCookies } = options;
  const { number, exchange } = running;
  const rules = { signInCookies, added, routes: [] };
  const check = (answer: EdgeAnswer) => checkAnswer(answer, rules);
  const refuse = (failure: Failure, headers = {}) => {
    running.failure = failure.code;
    const problem = problemOf(withReason(failure, options.whyRefused, running.mayHaveActed), {
      request: number,
      everyActionHadKey: running.everyActionHadKey,
    });
    return exchange.send(check({ ...problem, headers: { ...headers, ...problem.headers } }));
  };
  let outcome: RouteOutcome | undefined;
  try {
    const received = requestFor(passed, running, { ...options, check });
    outcome = await untilLeft(call, running, () => call.answer(received, member));
    if (running.isBrokenOff) {
      return; // It has another answer already, or none.
    }
    if (outcome.failure !== undefined) {
      await refuse(outcome.failure, outcome.headers);
    } else if (isStream(outcome.body) && options.mayStream?.() === false) {
      await refuse({ code: "system.busy" });
    } else {
      await exchange.send(check(outcome));
    }
  } catch (error) {
    if (!isGone(error, exchange.signal)) {
      call.failed(error); // Only the route knows its name, and its author has to find the place.
    }
    if (exchange.hasBegun && !running.isBrokenOff) {
      exchange.cut(); // So the other side sees that something is missing.
    } else if (!running.isBrokenOff) {
      await refuse({ code: outcome?.codeIfUnsendable ?? "system.unexpected" });
    }
  } finally {
    call.end("answered");
    await giveUp(outcome);
  }
}

/**
 * When the caller leaves, nothing waits for the code of the route any more. It may go on, or wait for ever for records
 * that it does not get.
 */
function untilLeft(
  call: Pick<PassedToRoute<unknown>["call"], "end">,
  running: RunningRequest,
  answer: () => Promise<RouteOutcome>,
): Promise<RouteOutcome> {
  const { exchange } = running;
  return new Promise((resolve, reject) => {
    const leave = () => {
      call.end("left");
      // Nobody reads it, but a program that ended its own request still waits until there is an answer.
      resolve({ failure: { code: running.codeIfOver } });
    };
    if (exchange.hasLeft) {
      leave();
      return;
    }
    exchange.onLeft(leave);
    const answering = answer();
    running.stillRuns = answering;
    answering.then((outcome) => {
      resolve(outcome);
      return exchange.hasLeft ? giveUp(outcome) : undefined;
    }, reject);
  });
}

/** Lets go of a body that nobody has read, such as the one of another server after a HEAD. */
async function giveUp(outcome: RouteOutcome | undefined): Promise<void> {
  const body = outcome?.failure === undefined ? outcome?.body : undefined;
  if (typeof body === "object" && !body.locked) {
    await body.cancel().catch(() => {}); // Its source may have failed, and nobody asks for it any more.
  }
}

function requestFor<Asker>(
  { request: { method, query }, namedWorkspace, links, member }: PassedToRoute<Asker>,
  running: RunningRequest,
  { limits, senderOf, check }: RouteOptions & Pick<RouteRequest, "check">,
): RouteRequest {
  const { exchange } = running;
  const { bytes, json } = bodyOf(exchange.incoming, limits, () => exchange.goOn());
  const { headers } = exchange.incoming;
  const { "content-length": length, "transfer-encoding": pieces, "idempotency-key": given } = headers;
  const key = Array.isArray(given) ? given[0] : given; // The server refuses a request that has it twice.
  return {
    query,
    check,
    ...(key !== undefined && { repeatKey: withoutQuotes(key) }),
    run: (action, begin) => (exchange.hasLeft ? new Promise(() => {}) : running.run(action, key !== undefined, begin)),
    workspace: namedWorkspace,
    links: { before: links.before, linkTo: (path, name = member?.name) => links.linkTo(path, name) },
    sender: () => senderOf(exchange),
    beginOutside: () => running.beginOutside(),
    async hasBody() {
      if (length !== undefined || pieces !== undefined) {
        return pieces !== undefined || Number(length) > 0;
      }
      // A Request that a program hands in needs neither of these headers.
      const read = method === "GET" || method === "HEAD" ? undefined : await outcomeOf(bytes());
      return read !== undefined && ("failure" in read || read.value.length > 0);
    },
    header(name) {
      const value = Object.hasOwn(headers, name) ? headers[name] : undefined;
      return Array.isArray(value) ? value.join(", ") : value;
    },
    bytes: () => outcomeOf(bytes()),
    json: () => outcomeOf(json()),
  };
}

/** `"k1"` and `k1` are one key, as over REST. Empty for a text that is neither. */
function withoutQuotes(header: string): string {
  const inQuotes = /^"((?:[ !#-[\]-~]|\\["\\])*)"$/.exec(header)?.[1];
  return inQuotes?.replace(/\\(.)/g, "$1") ?? /^[!#-[\]-~]+$/.exec(header)?.[0] ?? "";
}

/** A body that cannot be taken is a refusal that the caller hears. Everything else that fails is thrown on. */
const outcomeOf = <Value>(body: Promise<Value>): Promise<{ readonly value: Value } | { readonly failure: Failure }> =>
  body.then(
    (value) => ({ value }),
    (error: unknown) => {
      if (error instanceof BodyError) {
        return { failure: { code: error.code, message: error.message } };
      }
      throw error;
    },
  );
