// The guard with a name that leads to the servers of the tests, and with all that it tells.
import type { LookupAddress, lookup } from "node:dns";
import type { CallRequest } from "@unpublished/contracts";
import { type CallReport, type KnownServer, makeSend } from "../../src/send.ts";

export interface Given {
  /** What the system says for a name, one list for each time that it is asked. */
  readonly addresses?: readonly (readonly string[])[];
  readonly isAllowed?: (name: string, entry: string) => boolean;
}
const here = [["127.0.0.1"]];

export function guard({ addresses = here, isAllowed = () => true }: Given = {}) {
  const asked: string[] = [];
  const questions: string[] = [];
  const reports: CallReport[] = [];
  const answers = [...addresses];
  const fake = (name: string, _options: unknown, done: (error: Error | null, found: LookupAddress[]) => void) => {
    asked.push(name);
    const found = answers.length > 1 ? answers.shift() : answers[0];
    const list = (found ?? []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    setImmediate(() => (found === undefined ? done(new Error("ENOTFOUND"), []) : done(null, list)));
  };
  const send = makeSend({
    isAllowed: (name, entry) => {
      questions.push(`${name} ${entry}`);
      return isAllowed(name, entry);
    },
    report: (entry) => reports.push(entry),
    lookup: fake as unknown as typeof lookup,
  });
  const call = (
    address: string,
    request: Partial<CallRequest> = {},
    more: Partial<KnownServer> = {},
    signal?: AbortSignal,
  ) =>
    send(
      { name: "shop", owner: "app", seconds: 5, value: { address, from: "operator" }, ...more },
      { path: "/a", ...request },
      signal ?? new AbortController().signal,
    );
  return { asked, questions, reports, call };
}

/** What an error of a call shows. Whole, so nothing else is in it. */
export const failed = (reason: string) => ({
  ...{ name: "Error", message: `call.failed: ${reason}`, code: "call.failed", server: "shop", reason },
});
export const refused = (code: string) => ({ name: "Error", message: code, code, server: "shop" });
