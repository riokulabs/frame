// Runs the rules around a route from the outside in, and the route in their middle.
import {
  type AroundAnswer,
  type AroundCode,
  type AroundInput,
  type CanOfCode,
  type Failure,
  type RouteData,
  type RouteVisitor,
  untilCanEnds,
} from "@unpublished/contracts";
import { readingMethods } from "../address.ts";
import { type RouteAnswer, RouteRefusal, routeAnswerFrom, safeAsPage, UnsendableAnswer } from "../answer.ts";
import { type LimitedRequest, TakenPlaces } from "../limits/limits.ts";
import type { FoundRoute } from "../router.ts";
import { checkCaller, lacksScope, never, orRefusal, type RouteRun, readingFor, runRoute } from "../run-route.ts";
import { MessageCodeFailed, type MessageContext, takeMessage, type WhyNotSigned } from "../signed/signed.ts";
import type { KnownRule } from "./read-rule.ts";
import { RequestLimits } from "./request-limits.ts";
import { covers } from "./rule-address.ts";

/** `headers` of a refusal are those that a rule has added. */
export type RuledOutcome = (
  | (RouteAnswer & { readonly failure?: undefined })
  | { readonly failure: Failure; readonly headers?: RouteAnswer["headers"] }
) & {
  /** What the caller hears if this cannot be sent, after a rule had it in its hands. */
  readonly codeIfUnsendable?: string;
};

export interface RuledRun extends RouteRun {
  /** Those that can hold for this route, from the outside in. */
  readonly rules: readonly KnownRule[];
  /** The ID of the company, if the caller is known. */
  readonly workspace?: string;
  readonly counts: LimitedRequest["counts"];
  readonly who: LimitedRequest["who"];
  /** For a route that takes signed messages. */
  readonly messages?: Omit<MessageContext, "refused">;
  /** The log says why a message was refused. Whoever sent it hears the same in each case. */
  messageRefused(why: WhyNotSigned): void;
  /** When the request came. */
  readonly now: string;
  /** What the caller hears of this error. If it is a mistake in the code, it goes into the log too. */
  failed(error: unknown, rule?: KnownRule): Failure;
  /** The status that goes with the code of a refusal. */
  statusOf(code: string): number;
  /** A rule has set how long an answer may be kept, and that does not count for this route. */
  keepingIgnored(rule: KnownRule): void;
}

const unknown = "system.outcome_unknown";
/**
 * Nobody may take one of these for "nothing has changed", as they may every other refusal. The last two are about an
 * earlier request with the same repeat key.
 */
const maybeSaved = new Set([unknown, "request.in_progress", "request.replay_unavailable"]);
const saysNo = (outcome: RuledOutcome): boolean =>
  outcome.failure === undefined ? outcome.status >= 400 : !maybeSaved.has(outcome.failure.code);
const limitOfOpenRoute = { most: 60, milliseconds: 60_000 };

/** It never rejects. */
export async function runWithRules(found: FoundRoute, run: RuledRun): Promise<RuledOutcome> {
  const { signed } = found.route;
  if (signed === undefined) {
    return runInside(found, run);
  }
  const { messages } = run;
  if (messages === undefined) {
    throw new TypeError("This route takes signed messages, and nobody gave it the key.");
  }
  try {
    const message = await takeMessage(found, signed, run.request, { ...messages, refused: refusedIn(found, run) });
    // What nobody needs has the same answer as what was done, so the sender does not send it again.
    return message === undefined
      ? { status: 204, headers: {} }
      : await runInside(found, {
          ...run,
          message,
          ...(message.company !== undefined && { workspace: message.company }),
        });
  } catch (error) {
    const failure = run.failed(error instanceof MessageCodeFailed ? error.cause : error);
    return { failure: error instanceof MessageCodeFailed ? { code: "request.invalid" } : failure };
  }
}

/** Only those with a wrong signature count, for each sender and route. So nobody guesses without end. */
const refusedIn =
  ({ route }: FoundRoute, run: RuledRun) =>
  (why: WhyNotSigned) => {
    const places = new TakenPlaces({ ...run, workspace: undefined });
    const retryAfterSeconds = places.take({ name: `signature ${route.name}`, limit: limitOfOpenRoute, isKept: true });
    if (retryAfterSeconds !== undefined) {
      throw new RouteRefusal({ code: "limit.exceeded", retryAfterSeconds });
    }
    run.messageRefused(why);
  };

async function runInside(found: FoundRoute, run: RuledRun): Promise<RuledOutcome> {
  const { route, path } = found;
  // Without a caller who may ask at all, a route for members refuses by itself, and no rule hears of it.
  const isKnown = route.isOpen || (run.caller !== undefined && !lacksScope(route, run.caller));
  const rules = isKnown ? run.rules.filter(({ address }) => covers(address, route.address, path)) : [];
  let hasBegun = false;
  const handle = (input: object) => {
    hasBegun = true;
    return route.handle(input);
  };
  const visitor = once(async () => run.caller?.visitor());
  const rights = once(async () => {
    for (const { roles } of rules) {
      await checkRoles(roles, found, run);
    }
    if (!route.isOpen) {
      await checkCaller(route, run.caller);
    }
  });
  const limits = new RequestLimits({ found, run, rights });
  const answerOfRoute = async (): Promise<RuledOutcome> => {
    try {
      if (route.limit !== undefined && (!route.isOpen || route.signed !== undefined)) {
        await limits.take({ name: route.name, limit: route.limit });
      }
    } catch (error) {
      return { failure: run.failed(error) };
    }
    const { saved } = limits;
    const answer = async () => {
      if (saved instanceof RouteRefusal) {
        throw saved;
      }
      return (
        saved ??
        runRoute({ ...found, route: { ...route, handle } }, { ...run, listen: listenWithin(rules, found, run) })
      );
    };
    const outcome = await answer().catch((error) => ({ failure: run.failed(error) }));
    // At a repeat the code of the route does not run. Its change is saved all the same.
    hasBegun ||= !saysNo(outcome);
    return outcome;
  };
  const outcomeFrom = (index: number): Promise<RuledOutcome> => {
    if (run.life.isOver) {
      // Whoever asked is gone, or was told to try again. A change that starts now would be made twice.
      return never(run.life);
    }
    const rule = rules[index];
    return rule === undefined
      ? answerOfRoute()
      : runRule({
          rule,
          found,
          run,
          visitor,
          rights,
          limits,
          inner: () => outcomeFrom(index + 1),
          // Whoever hears "unexpected" may take it for "nothing happened".
          lateCode: () => (hasBegun && !readingMethods.includes(route.address.method) ? unknown : "system.unexpected"),
        });
  };
  if (route.isOpen && route.signed === undefined) {
    // Before all rules, and for good, so that a stranger cannot keep the code of rules at work without end.
    try {
      await limits.take({ name: route.name, limit: route.limit ?? limitOfOpenRoute, isKept: true });
    } catch (error) {
      return { failure: run.failed(error) };
    }
  }
  return outcomeFrom(0);
}

function once<Value>(ask: () => Promise<Value>): () => Promise<Value> {
  let asked: Promise<Value> | undefined;
  return () => {
    asked ??= ask();
    return asked;
  };
}

interface RuleRun {
  readonly rule: KnownRule;
  readonly found: FoundRoute;
  readonly run: RuledRun;
  visitor(): Promise<RouteVisitor | undefined>;
  /** Throws for whoever may not call the route, also because of a later rule. It asks only once. */
  rights(): Promise<void>;
  readonly limits: RequestLimits;
  /** The later rules and the route. */
  inner(): Promise<RuledOutcome>;
  /** For an error of the rule after `next`. */
  lateCode(): string;
}

async function runRule(options: RuleRun): Promise<RuledOutcome> {
  const { found, run, inner, limits, rule } = options;
  const { roles, limit, code } = rule;
  const input = once(() => inputFor(options));
  try {
    await checkRoles(roles, found, run);
    if (limit !== undefined && limits.saved === undefined) {
      const sharedBy = await sharedByOf(options, input);
      await limits.take({ name: rule.id, limit, ...(sharedBy !== undefined && { sharedBy }) });
    }
    return code === undefined ? inner() : await orRefusal(() => runCode(code, options, input));
  } catch (error) {
    return { failure: run.failed(error, options.rule) };
  }
}

/** What the code of one rule gets for a request, also the one that says who shares its limit. */
interface GivenToRule {
  readonly given: AroundInput;
  readonly ofCode: CanOfCode;
}

/** Nothing if the request counts for its caller. */
async function sharedByOf(
  { rule: { by, code }, run: { workspace }, rights, limits }: RuleRun,
  input: () => Promise<GivenToRule>,
): Promise<string | undefined> {
  // Where nobody is signed in, all strangers together are no company: one could use up what the others have.
  if (by === undefined || (by === "company" && workspace === undefined)) {
    return undefined;
  }
  await rights(); // Before the place is taken: it is missing for others as long as somebody without the right holds it.
  if (by === "company") {
    return `company ${workspace}`;
  }
  const { given: forCode, ofCode } = await input();
  limits.codeBegins();
  const given = await by(forCode);
  const forgotten = code === undefined ? ofCode.end() : ofCode.forgotten();
  if (forgotten !== undefined) {
    throw forgotten;
  }
  if (given === undefined || given === null || given === "") {
    return undefined;
  }
  if (typeof given !== "string") {
    throw new UnsendableAnswer('gave something else than a text in "by"', "return a text, or nothing.");
  }
  return `text ${given}`;
}

/** Whoever listens has to have a role of each rule for as long as they do, and not only when they began. */
function listenWithin(rules: readonly KnownRule[], found: FoundRoute, run: RuledRun): RuledRun["listen"] {
  const { listen } = run;
  return (
    listen &&
    ((asked) =>
      listen({
        ...asked,
        async mayStillAsk(now) {
          for (const { roles } of rules) {
            await checkRoles(roles, found, now);
          }
          await asked.mayStillAsk(now);
        },
      }))
  );
}

async function checkRoles(
  roles: readonly string[] | undefined,
  { route }: FoundRoute,
  { caller }: Pick<RuledRun, "caller">,
): Promise<void> {
  if (roles === undefined) {
    return;
  }
  if (caller === undefined || route.isOpen) {
    throw new RouteRefusal({ code: "auth.required" }); // An open route has nobody whose roles could count.
  }
  const own = await caller.roles();
  if (!roles.some((role) => own.includes(role))) {
    throw new RouteRefusal({ code: "access.denied" });
  }
}

/**
 * A rule can be all that stands before a route. If it has forgotten to wait for its `can`, it has let everybody pass, and
 * nothing behind it may run.
 */
async function noneForgotten({ forgotten }: CanOfCode): Promise<void> {
  if (forgotten() === undefined) {
    return;
  }
  // `Promise.all([can("invoice.read"), next()])` begins to wait only after this call.
  await new Promise((resolve) => setImmediate(resolve));
  const call = forgotten();
  if (call !== undefined) {
    throw call;
  }
}

/** Throws what fails before `next`. */
async function runCode(code: AroundCode, options: RuleRun, inputOf: () => Promise<GivenToRule>): Promise<RuledOutcome> {
  const { run, inner, limits } = options;
  const { given, ofCode } = await inputOf();
  limits.codeBegins();
  let later: Promise<{ readonly outcome: RuledOutcome; readonly shown: AroundAnswer }> | undefined;
  let hasEnded = false;
  // It never throws by itself, only through its promise: called from a timer, an error would end the whole app.
  const next = async (): Promise<AroundAnswer> => {
    await noneForgotten(ofCode);
    if (hasEnded) {
      // The caller has an answer already, and would never hear what the route did.
      throw new TypeError(
        "A rule called next after it had ended, so the route did not run. Write await before next().",
      );
    }
    if (later !== undefined) {
      throw new TypeError("A rule can call next only once.");
    }
    later = inner().then((outcome) => ({ outcome, shown: shownFrom(outcome, run) }));
    return (await later).shown;
  };
  let value: unknown;
  let thrown: { readonly error: unknown } | undefined;
  try {
    value = await untilCanEnds(ofCode, () => code(given, next));
  } catch (error) {
    thrown = { error };
  }
  hasEnded = true;
  const called = later as typeof later | undefined; // TypeScript does not see that `next` has changed it.
  if (called === undefined) {
    if (thrown !== undefined) {
      throw thrown.error;
    }
    if (value === undefined) {
      const fix = "write await next(), or return an answer.";
      throw new UnsendableAnswer("neither called next nor gave an answer", fix);
    }
    return withoutKeeping(routeAnswerFrom(value, options.run.request.links.before), {}, options);
  }
  // Also if the rule forgot to wait: nobody answers while the route still runs.
  return outcomeAfter({ ...(await called), value, thrown }, options);
}

interface EndedRule {
  /** Of the later rules and the route. */
  readonly outcome: RuledOutcome;
  /** The same as the rule has seen it, with its changes. */
  readonly shown: AroundAnswer;
  /** What the rule returned. */
  readonly value: unknown;
  readonly thrown: { readonly error: unknown } | undefined;
}

/** After `next`, the route may have changed something. So whatever goes wrong here, nobody hears that nothing happened. */
async function outcomeAfter({ outcome, shown, value, thrown }: EndedRule, options: RuleRun): Promise<RuledOutcome> {
  const { rule, run, lateCode } = options;
  try {
    if (thrown !== undefined) {
      throw thrown.error;
    }
    if (value === undefined || value === shown) {
      const passedOn = withoutKeeping({ ...outcome, headers: headersFrom(shown) }, outcome.headers ?? {}, options);
      const safe = passedOn.failure === undefined ? safeAsPage(passedOn) : passedOn;
      return { ...safe, codeIfUnsendable: lateCode() };
    }
    const answer = withoutKeeping(routeAnswerFrom(value, run.request.links.before), {}, options);
    if (answer.status >= 400 && lateCode() === unknown && !saysNo(outcome)) {
      throw new UnsendableAnswer("said no after the route had run", "refuse before next(), not after it.");
    }
    await letGo(outcome);
    return { ...answer, codeIfUnsendable: lateCode() };
  } catch (error) {
    await letGo(outcome);
    // It stands in the log like any mistake. A refusal is one here too: the route has run already.
    const late = error instanceof UnsendableAnswer ? error : new Error("A rule failed after next.", { cause: error });
    run.failed(late, rule);
    return { failure: { code: lateCode() } };
  }
}

async function inputFor({ rule: { address }, found, run, visitor }: RuleRun): Promise<GivenToRule> {
  const { route, path } = found;
  const { ofCode, data, can, use, log, measure } = readingFor(route, run);
  const params = address.parts.flatMap((part, index) =>
    "placeholder" in part ? [[part.placeholder, path[index]]] : [],
  );
  const given: AroundInput = Object.freeze({
    params: Object.freeze(Object.fromEntries(params)),
    data: route.isOpen ? undefined : (data as RouteData),
    can,
    who: await visitor(),
    workspace: run.workspace,
    now: run.now,
    use,
    log,
    measure,
    route: Object.freeze({ method: route.address.method, address: route.name.slice(route.name.indexOf(" ") + 1) }),
  });
  return { given, ofCode };
}

function shownFrom(outcome: RuledOutcome, { statusOf }: RuledRun): AroundAnswer {
  const headers = structuredClone({ ...outcome.headers });
  if (outcome.failure !== undefined) {
    const { code } = outcome.failure;
    return Object.freeze({ status: statusOf(code), code, headers });
  }
  const { status, body } = outcome;
  const isJson = typeof body === "string" && outcome.headers["content-type"] === "application/json";
  return Object.freeze({ status, headers, ...(isJson && valueIn(body)) });
}

/** Nothing for a text that only says that it is JSON. */
function valueIn(body: string): { readonly value?: unknown } {
  try {
    return { value: JSON.parse(body) };
  } catch {
    return {};
  }
}

/** In small letters. If a name stands there twice, the one that was added later counts. */
function headersFrom({ headers }: AroundAnswer): RouteAnswer["headers"] {
  const entries = Object.entries(headers).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries.map(([name, value]) => [name.toLowerCase(), value]));
}

const saysHowLong = /(?:^|-)(?:cache|surrogate|edge)-control$|(?:^|-)expires$/u;

/** An answer that belongs to one caller must never be kept for others because of a rule that did not think of it. */
function withoutKeeping<Outcome extends RuledOutcome>(
  outcome: Outcome,
  before: RouteAnswer["headers"],
  { rule, found: { route }, run }: RuleRun,
): Outcome {
  if (route.isOpen && !route.asksWho) {
    return outcome;
  }
  const given = Object.entries(outcome.headers ?? {});
  const kept = given.filter(([name, value]) => !saysHowLong.test(name) || value === before[name]);
  const own = Object.entries(before).filter(([name]) => saysHowLong.test(name));
  if (kept.length < given.length) {
    run.keepingIgnored(rule);
  }
  return { ...outcome, headers: { ...Object.fromEntries(kept), ...Object.fromEntries(own) } };
}

/** Lets go of a body that nobody will read, such as the one of another server. */
async function letGo(outcome: RuledOutcome): Promise<void> {
  const body = outcome.failure === undefined ? outcome.body : undefined;
  if (typeof body === "object" && !body.locked) {
    await body.cancel().catch(() => {}); // Its source may have failed, and nobody asks for it any more.
  }
}
