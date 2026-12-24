// Calls the actions of an app as somebody in one workspace (RFC 33 rules 14 and 15).
import type { ActionAnswer, ActionFailure, Asker } from "@unpublished/contracts";
import { MemberError } from "@unpublished/control-plane";
import type { OpenApp } from "@unpublished/runtime";

export interface TestWorkspace {
  readonly id: string;
  /** It may do everything that a role can allow. Each restriction holds for it. */
  readonly system: TestClient;
  /** A new member with these roles of the app, or with `owner`. They may do what these allow, and nothing more. */
  member(options: { readonly roles: readonly string[]; readonly name?: string }): Promise<TestClient>;
}
export interface TestClient {
  /** The ID of the member who asks. Absent for `system`. */
  readonly member?: string;
  /** Gives the output, or throws an `ActionError`. */
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  tryRun(action: string, input: unknown): Promise<ActionAnswer>;
}

/** An action that was refused, or that failed. */
export class ActionError extends Error {
  readonly code: string;
  /** Of the input. */
  declare readonly fields?: readonly string[];

  constructor({ code, message, fields }: Pick<ActionFailure, "code" | "message" | "fields">) {
    super(message);
    this.name = "ActionError";
    this.code = code;
    Object.assign(this, fields && { fields });
  }
}

/** Only an app that the kit prepared has this role. */
const system: Asker = { kind: "system", role: "test.all" };

export function workspaceIn(id: string, { runner, addMember }: Pick<OpenApp, "runner" | "addMember">): TestWorkspace {
  const clientOf = (asker: Asker): TestClient => {
    const tryRun: TestClient["tryRun"] = (action, input) =>
      runner.runAction({ workspaceId: id, asker, action, input, cause: "request" });
    return {
      tryRun,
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
      return { member, ...clientOf({ kind: "member", member }) };
    },
  };
}

function refuse(error: unknown): never {
  if (error instanceof MemberError && error.role !== undefined) {
    throw Object.assign(new Error(`${error.message} Name one of its roles.`), { code: "test.unknown_role" });
  }
  throw error;
}
