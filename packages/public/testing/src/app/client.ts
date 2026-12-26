// Calls the actions and the addresses of an app, and reads its records, as somebody in one workspace (RFC 33 rules 14 to 16).
import { channel } from "node:diagnostics_channel";
import type { ActionAnswer, ActionFailure, Asker, FoundRecord, Page, Question } from "@unpublished/contracts";
import { MemberError } from "@unpublished/control-plane";
import { DataError } from "@unpublished/data";
import type { OpenApp } from "@unpublished/runtime";
import { callerFor, isAddress, type Reached, type SignedOptions, type TestCaller } from "./caller.ts";

export interface TestWorkspace {
  readonly id: string;
  /** It may do everything that a role can allow. Each restriction holds for it. */
  readonly system: TestClient;
  /** A new member with these roles of the app, or with `owner`. They may do what these allow, and nothing more. */
  member(options: { readonly roles: readonly string[]; readonly name?: string }): Promise<TestMember>;
  /** Somebody who is not signed in, or another program that signs what it sends. */
  readonly stranger: TestCaller<SignedOptions>;
}
/** `get` with an address calls it, and with a collection and an ID it reads a record. */
export type TestMember = TestClient & TestCaller & { readonly member: string };
export interface TestClient {
  /** The ID of the member who asks. Absent for `system`. */
  readonly member?: string;
  /** Gives the output, or throws an `ActionError`. */
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  tryRun(action: string, input: unknown): Promise<ActionAnswer>;
  /** Gives a page of the records that this one may read. A refusal is an `ActionError`. */
  find(question: Question): Promise<Page>;
  /** Gives one record. Without one that this one may read, it throws an `ActionError` with `data.not_found`. */
  get(collection: string, id: string, options?: Pick<Question, "select">): Promise<FoundRecord>;
}

/** An action or a question that was refused, or an action that failed. */
export class ActionError extends Error {
  readonly code: string;
  /** Of the input, or of the question. */
  declare readonly fields?: readonly string[];

  constructor({ code, message, fields }: Pick<ActionFailure, "code" | "message" | "fields">) {
    super(message);
    this.name = "ActionError";
    this.code = code;
    Object.assign(this, fields && { fields });
  }
}

/** Whoever runs the tests of an author hears here when a call begins and ends (RFC 33 rule 34). */
export const calls = channel("app-test:call");
export interface CallHeard {
  readonly call: number;
  readonly is: "begun" | "over";
}
let last = 0;

async function heard<T>(work: () => Promise<T>): Promise<T> {
  last += 1;
  const call = last;
  calls.publish({ call, is: "begun" } satisfies CallHeard);
  try {
    return await work();
  } finally {
    calls.publish({ call, is: "over" } satisfies CallHeard);
  }
}

/** Only an app that the kit prepared has this role. */
const system: Asker = { kind: "system", role: "test.all" };

export function workspaceIn(
  id: string,
  { runner, addMember, find, ...reached }: Pick<OpenApp, "runner" | "addMember" | "find"> & Reached,
): TestWorkspace {
  const clientOf = (asker: Asker): TestClient => {
    const tryRun: TestClient["tryRun"] = (action, input) =>
      heard(() => runner.runAction({ workspaceId: id, asker, action, input, cause: "request" }));
    const ask: TestClient["find"] = (question) =>
      heard(() => find({ workspaceId: id, asker, question })).catch(refuseQuestion);
    return {
      tryRun,
      find: ask,
      async get(from, record, { select } = {}) {
        const where = { field: "id", op: "eq", value: record };
        const { records } = await ask({ from, where, limit: 1, ...(select && { select }) });
        // The same for one that is hidden, one of another workspace and one that nobody has.
        return records[0] ?? refuseQuestion(new DataError("data.not_found", "There is no such record."));
      },
      async run(action, input) {
        const answer = await tryRun(action, input);
        if (!answer.ok) {
          throw new ActionError(answer);
        }
        return answer.output;
      },
    };
  };
  return {
    id,
    system: clientOf(system),
    async member(options) {
      const member = await addMember(id, options).catch(refuse);
      const client = clientOf({ kind: "member", member });
      const caller = callerFor(reached, { workspaceId: id, member }, heard);
      const get = (...given: Parameters<TestClient["get"]> | Parameters<TestCaller["get"]>) =>
        isAddress(given[0])
          ? caller.get(...(given as Parameters<TestCaller["get"]>))
          : client.get(...(given as Parameters<TestClient["get"]>));
      return { ...client, ...caller, member, get: get as TestMember["get"] };
    },
    stranger: callerFor(reached, { workspaceId: id }, heard),
  };
}

function refuseQuestion(error: unknown): never {
  if (error instanceof DataError) {
    const { code, message, fields } = error;
    throw new ActionError({ code, message, ...(fields.length > 0 && { fields }) });
  }
  throw error;
}

function refuse(error: unknown): never {
  if (error instanceof MemberError && error.role !== undefined) {
    throw Object.assign(new Error(`${error.message} Name one of its roles.`), { code: "test.unknown_role" });
  }
  throw error;
}
