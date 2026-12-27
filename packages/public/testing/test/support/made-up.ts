// Workspaces without an app, for tests of what is sent to one.
import assert from "node:assert/strict";
import type { ActionAnswer } from "@unpublished/contracts";
import type { TestClient, TestWorkspace } from "@unpublished/testing";

export type Input = Readonly<Record<string, unknown>>;
export type Sent = {
  readonly workspace: string;
  readonly by: string;
  readonly action: string;
  readonly input: Input;
};

export const uuid = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
export const refused = (code: string): ActionAnswer => ({ ok: false, code, message: "No." });

/** Workspaces that are made up. `answer` says what an action gives, and without it the action succeeds with a new ID. */
export function madeUp(answer: (sent: Sent) => ActionAnswer | undefined | Promise<never> = () => undefined) {
  const sent: Sent[] = [];
  let [workspaces, ids] = [0, 0];
  const newId = () => {
    ids += 1;
    return uuid(ids);
  };
  const workspace = async (): Promise<TestWorkspace> => {
    workspaces += 1;
    const id = `w${workspaces}`;
    const other = () => assert.fail("Only tryRun is expected.");
    const caller = { get: other, query: other, post: other, put: other, patch: other, delete: other };
    const client = (by: string): TestClient => ({
      ...{ run: other, get: other, find: other, page: other },
      async tryRun(name, input) {
        const request = { workspace: id, by, action: name, input: input as Input };
        sent.push(request);
        return (await answer(request)) ?? { ok: true, output: { id: newId() }, hidden: false, repeated: false };
      },
    });
    return {
      ...{ id, system: client("system") },
      async member() {
        const member = newId();
        return { ...client(member), ...caller, member };
      },
      stranger: caller,
    };
  };
  return { workspace, sent };
}
