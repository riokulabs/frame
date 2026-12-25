// What a request asks before its action begins: who asks, and whether the records that they name are there for them.
import type { Principal } from "@unpublished/access";
import type { RecordStore } from "@unpublished/data";
import type { ActionRequest, World } from "./perform.ts";

/** Whoever has a transaction for the questions of a request can give it, so that these need none of their own. */
export interface Beforehand extends Pick<RecordStore, "answerOf" | "missing" | "read"> {
  /** Whoever asks, with the roles of now. */
  principals(): Promise<readonly Principal[]>;
  /** Fulfilled when its connection is free. A hook and the action take one of their own, and a request holds only one. */
  end(): Promise<void>;
}

/** The caller is gone, so nobody waits for an answer, and nothing of the action has begun. That is no fault of the app. */
export class CallerLeft extends Error {}

/** Only for the door of the runner: every step inside has to know it, or it takes this for a fault of the app. */
export function reasonOf(error: unknown): never {
  throw error instanceof CallerLeft ? error.cause : error;
}

export const beforehandOf = ({ data, principalsOf }: World, { workspaceId, asker }: ActionRequest): Beforehand => ({
  principals: () => data.at(workspaceId, (at) => principalsOf(at, asker)),
  answerOf: (...given) => data.answerOf(...given),
  missing: (...given) => data.missing(...given),
  read: (...given) => data.read(...given),
  end: async () => {},
});
