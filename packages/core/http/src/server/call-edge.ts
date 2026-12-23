// Lets an edge answer one request, for the workspace and the asker that the checks found (RFC 36 rules 26 to 30 and 32).
import type { EdgeContext, EdgeRequest, Failure, PluginCode } from "@unpublished/contracts";
import { checkAnswer, makeLinkTo, problemOf, transmit } from "../answer/answer.ts";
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
export interface CallOptions<Asker> {
  readonly signInCookies: readonly string[];
  readonly body: BodyLimits;
  readonly contextOf: (
    edge: string,
    at: { readonly workspaceId: string; readonly asker: Asker; readonly request: string },
  ) => GivenContext;
  readonly report: (entry: Answered | EdgeFault) => void;
}

export function makeCallEdge<Asker>({ signInCookies, body, contextOf, report }: CallOptions<Asker>) {
  return async (passed: Passed<Asker, Edge>, running: RunningRequest): Promise<void> => {
    const { exchange, number } = running;
    const { incoming, response, signal } = exchange;
    const { edge, workspaceId, asker, headers: added } = passed;
    const rules = { signInCookies, added, routes: edge.routes ?? [] };
    const state = { isOver: false };
    const failed = (failure: Failure) =>
      problemOf(failure, { request: number, everyActionHadKey: running.everyActionHadKey });
    const send = async (answer: Parameters<typeof checkAnswer>[0]) => {
      if (running.isBrokenOff) {
        return; // It has another answer already, or none.
      }
      const checked = checkAnswer(answer, rules);
      await transmit(exchange, checked);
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
      const goOn = () => {
        if (headers.expect?.toLowerCase() === "100-continue" && !response.headersSent) {
          response.writeContinue();
        }
      };
      const request: EdgeRequest = {
        method,
        path: passed.path,
        query,
        headers,
        signal,
        ...bodyOf(incoming, body, goOn),
      };
      given = contextOf(edge.key, { workspaceId, asker, request: number });
      const context = contextFor(given, { state, running, failed, linkTo: makeLinkTo(passed.base) });
      await send(await edge.answer(context, request));
    } catch (error) {
      const known = failureIn(given, error);
      if (known === undefined && !isGone(error, signal)) {
        report({ event: "system.unexpected", request: number, edge: edge.key, error });
      }
      if (response.headersSent && !running.isBrokenOff) {
        response.destroy(); // So the other side sees that something is missing.
      } else {
        await send(failed(known ?? { code: "system.unexpected" }));
      }
    } finally {
      state.isOver = true;
    }
  };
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
      return running.run(action, key !== undefined, () => given.run(action, input, key));
    },
    async find(question) {
      refuseLate(state, running);
      return given.find(question);
    },
    linkTo,
    failureOf: (error) => failureIn(given, error),
    failed,
  });
}

function refuseLate({ isOver }: Own["state"], { isBrokenOff }: RunningRequest): void {
  if (isOver || isBrokenOff) {
    throw new Error("This request has its answer already. Nothing runs for it any more.");
  }
}

const failureIn = (given: GivenContext | undefined, error: unknown): Failure | undefined =>
  error instanceof BodyError ? { code: error.code, message: error.message } : given?.failureOf(error);

/** Nobody waits for the answer any more. That is no fault of the edge. */
const isGone = (error: unknown, { aborted, reason }: AbortSignal) =>
  aborted && (error === reason || (error instanceof Error && "code" in error && gone.includes(String(error.code))));
const gone = ["ABORT_ERR", "ERR_STREAM_PREMATURE_CLOSE"];
