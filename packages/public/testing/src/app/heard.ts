// Tells whoever runs the tests of an author about each call of a client: when it begins and ends, and what it was about.
import { channel } from "node:diagnostics_channel";
import { DataError } from "@unpublished/data";
import type { StoredTable } from "../stored.ts";

/** Whoever runs the tests of an author hears here when a call begins and ends (RFC 33 rule 34). */
export const calls = channel("app-test:call");
export interface CallHeard {
  readonly call: number;
  readonly is: "begun" | "over";
}

/** Whoever compares two databases hears here what was sent and what came. Without anybody who listens, nothing is copied. */
export const answers = channel("app-test:answer");
export interface AskedCall {
  /** An action, a question about a collection, or an address with its method. */
  readonly kind: "action" | "collection" | "address";
  readonly name: string;
  readonly sent: unknown;
}
export type AnswerHeard =
  | {
      readonly call: number;
      readonly is: "begun";
      readonly asked: AskedCall & { readonly owner?: string | undefined };
      readonly workspace: string;
      /** Everything that the workspace holds now. */
      readonly look: () => Promise<readonly StoredTable[]>;
    }
  | { readonly call: number; readonly is: "over"; readonly came: unknown };

/** What one can see of the app from outside a call. */
export interface Seen {
  ownerOf(kind: AskedCall["kind"], name: string): string | undefined;
  /** The workspace was asked for something, so its rows count at the end of the test. */
  asks(workspace: string): void;
  look(workspace: string): Promise<readonly StoredTable[]>;
}

/** Makes one call. `cameOf` gives what is compared of an answer. */
export type Hear = <T>(asked: AskedCall, work: () => Promise<T>, cameOf: (answer: T) => unknown) => Promise<T>;

let last = 0;

export const hearIn =
  (workspace: string, seen: Seen): Hear =>
  async (asked, work, cameOf) => {
    last += 1;
    const call = last;
    const isWritten = answers.hasSubscribers;
    calls.publish({ call, is: "begun" } satisfies CallHeard);
    if (isWritten) {
      seen.asks(workspace);
      const owned = { ...asked, owner: seen.ownerOf(asked.kind, asked.name) };
      const look = () => seen.look(workspace);
      answers.publish({ call, is: "begun", asked: owned, workspace, look } satisfies AnswerHeard);
    }
    let came: unknown;
    try {
      const answer = await work();
      came = isWritten ? await cameOf(answer) : undefined;
      return answer;
    } catch (error) {
      came = refusalIn(error);
      throw error;
    } finally {
      if (isWritten) {
        answers.publish({ call, is: "over", came } satisfies AnswerHeard);
      }
      calls.publish({ call, is: "over" } satisfies CallHeard);
    }
  };

function refusalIn(error: unknown): unknown {
  if (error instanceof DataError) {
    const { code, message, fields } = error;
    return { code, message, fields };
  }
  return { thrown: error instanceof Error ? error.message : String(error) };
}
