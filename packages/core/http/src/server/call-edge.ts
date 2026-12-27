// Lets an edge answer one request, for the workspace and the asker that the checks found (RFC 36 rules 26 to 30 and 32).
import type { EdgeAnswer, EdgeContext, EdgeRequest, Failure, PluginCode } from "@unpublished/contracts";
import { checkAnswer, isStream, makeLinkTo, problemOf, type WhyRefused, withReason } from "../answer/answer.ts";
import type { EdgeAddresses, Passed } from "../checks/checks.ts";
import { BodyError, type BodyLimits, bodyOf } from "../request/request.ts";
import type { RunningRequest } from "./running-requests.ts";

export interface Edge extends EdgeAddresses {
  readonly answer: NonNullable<PluginCode["answer"]>;
  /** The patterns that its `describe` gave at the start. */
  readonly routes?: readonly string[];
}
/**
 * What `http` does not know itself. Whoever makes it fixes the asker and the workspace in it.
 * Its `failureOf` is only for the errors of its `find`.
 */
export type GivenContext = Omit<EdgeContext, "linkTo" | "failed">;

export interface Answered {
  readonly event: "request.answered";
  readonly request: string;
  readonly edge: string;
  /** One of the patterns of the edge, or `other`. */
  readonly route: string;
  readonly status: number;
}
export interface EdgeFault {
  readonly event: "system.unexpected";
  readonly request: string;
  readonly edge: string;
  readonly error: unknown;
}
/** One request for an edge, as whoever adds to its answer sees it. */
export interface ExtendedRequest<Asker> {
  readonly method: string;
  /** The parts of the whole address. */
  readonly path: readonly string[];
  readonly query: EdgeRequest["query"];
  readonly workspaceId: string;
  readonly asker: Asker;
}
interface AddedFor {
  readonly failed: (failure: Failure) => EdgeAnswer;
  /** Aborted when nobody waits for the answer any more. Then no more code may begin for it. */
  readonly signal: AbortSignal;
}
/** Gives what is sent in place of the answer. It never rejects. */
export type AddToAnswer = (answer: EdgeAnswer, request: AddedFor) => Promise<EdgeAnswer>;
export interface CallOptions<Asker> {
  readonly signInCookies: readonly string[];
  readonly body: BodyLimits;
  readonly contextOf: (
    edge: string,
    at: {
      readonly workspaceId: string;
      readonly asker: Asker;
      readonly proven?: true | undefined;
      readonly request: string;
    },
  ) => GivenContext;
  /** What the app adds at this address. For most, nothing. */
  readonly addTo?: (request: ExtendedRequest<Asker>) => AddToAnswer | undefined;
  readonly report: (entry: Answered | EdgeFault) => void;
  readonly whyRefused?: WhyRefused;
  readonly mayStream?: () => boolean;
}

export function makeCallEdge<Asker>({
  signInCookies,
  body,
  contextOf,
  addTo,
  report,
  whyRefused,
  mayStream,
}: CallOptions<Asker>) {
  async function withAdded(
    answer: EdgeAnswer,
    { base, path, request, workspaceId, asker }: Passed<Asker, Edge>,
    { failed, signal }: AddedFor,
  ): Promise<EdgeAnswer> {
    const { method, query } = request;
    const add = addTo?.({ method, path: [...base.edge, ...path], query, workspaceId, asker });
    return add === undefined ? answer : add(answer, { failed, signal });
  }
  return async (passed: Passed<Asker, Edge>, running: RunningRequest): Promise<void> => {
    const { exchange, number } = running;
    const { signal } = exchange;
    const { edge, workspaceId, asker, proven, headers: added } = passed;
    const rules = { signInCookies, added, routes: edge.routes ?? [] };
    const state = { isOver: false };
    let lastFailure: string | undefined;
    const failed = (failure: Failure) => {
      lastFailure = failure.code;
      return problemOf(withReason(failure, whyRefused, running.mayHaveActed), {
        request: number,
        everyActionHadKey: running.everyActionHadKey,
      });
    };
    const send = async (answer: Parameters<typeof checkAnswer>[0]) => {
      if (running.isBrokenOff) {
        return; // It has another answer already, or none.
      }
      const checked = checkAnswer(answer, rules);
      running.failure = checked.status >= 400 ? lastFailure : undefined;
      await exchange.send(checked);
      report({
        event: "request.answered",
        request: number,
        edge: edge.key,
        route: checked.route,
        status: checked.status,
      });
    };
    let given: GivenContext | undefined;
    try {
      const { method, query, headers } = passed.request;
      const request: EdgeRequest = {
        method,
        path: passed.path,
        query,
        headers,
        signal,
        ...bodyOf(exchange.incoming, body, () => exchange.goOn()),
      };
      given = contextOf(edge.key, { workspaceId, asker, proven, request: number });
      const context = contextFor(given, { state, running, failed, linkTo: makeLinkTo(passed.base) });
      const answer = await withAdded(await edge.answer(context, request), passed, { failed, signal });
      await send(sendable(answer, running, mayStream) ?? failed({ code: "system.busy" }));
    } catch (error) {
      const known = failureIn(given, error);
      if (known === undefined && !isGone(error, signal)) {
        report({ event: "system.unexpected", request: number, edge: edge.key, error });
      }
      if (exchange.hasBegun && !running.isBrokenOff) {
        exchange.cut(); // So the other side sees that something is missing.
      } else {
        await send(failed(known ?? { code: "system.unexpected" }));
      }
    } finally {
      state.isOver = true;
    }
  };
}

/** Nothing for a stream that has no place. Nobody asks for one if the request has another answer already. */
function sendable(
  answer: EdgeAnswer,
  { isBrokenOff }: RunningRequest,
  mayStream: (() => boolean) | undefined,
): EdgeAnswer | undefined {
  return isStream(answer.body) && !isBrokenOff && mayStream?.() === false ? undefined : answer;
}

interface Own extends Pick<EdgeContext, "failed" | "linkTo"> {
  readonly state: { readonly isOver: boolean };
  readonly running: RunningRequest;
}

/** Each part is named here, so the edge sees nothing else that `given` may have. */
function contextFor(given: GivenContext, { state, running, failed, linkTo }: Own): EdgeContext {
  return Object.freeze<EdgeContext>({
    settings: given.settings,
    actions: given.actions,
    described: given.described,
    use: (name) => given.use(name),
    async run(action, input, key) {
      refuseLate(state, running);
      if (running.asked?.kind !== "action" && given.actions.catalog.some(({ name }) => name === action)) {
        running.asked = { kind: "action", name: action };
      }
      return running.run(action, key !== undefined, () => given.run(action, input, key));
    },
    async find(question) {
      refuseLate(state, running);
      noteRead(given, running, question);
      return given.find(question);
    },
    async get(collection, id, options) {
      refuseLate(state, running);
      noteRead(given, running, { from: collection, where: { field: "id", op: "eq" } });
      return given.get(collection, id, options);
    },
    async history(collection, id, options) {
      refuseLate(state, running);
      return given.history(collection, id, options);
    },
    linkTo,
    failureOf: (error) => failureIn(given, error),
    failed,
  });
}

/** Only the name of a collection that there is: a plugin hands on what somebody typed. */
function noteRead({ described }: GivenContext, running: RunningRequest, question: unknown): void {
  const { from, where } = (question ?? {}) as {
    readonly from?: unknown;
    readonly where?: { readonly field?: unknown; readonly op?: unknown };
  };
  const name = described.collections.find((collection) => collection.name === from)?.name;
  if (name !== undefined) {
    const isOne = where?.field === "id" && where.op === "eq";
    running.asked ??= { kind: isOne ? "record" : "list", name };
  }
}

function refuseLate({ isOver }: Own["state"], { isBrokenOff }: RunningRequest): void {
  if (isOver || isBrokenOff) {
    throw new Error("This request has its answer already. Nothing runs for it any more.");
  }
}

const failureIn = (given: GivenContext | undefined, error: unknown): Failure | undefined =>
  error instanceof BodyError ? { code: error.code, message: error.message } : given?.failureOf(error);

/** Nobody waits for the answer any more. That is no fault of the app. */
export const isGone = (error: unknown, { aborted, reason }: AbortSignal) =>
  aborted && (error === reason || (error instanceof Error && "code" in error && gone.includes(String(error.code))));
const gone = ["ABORT_ERR", "ERR_STREAM_PREMATURE_CLOSE"];
