// Which jobs a process takes next. It goes from company to company, so a large one does not keep the others waiting.
import { randomUUID } from "node:crypto";
import type { JobStore, TakenJob } from "@unpublished/database";

const passedOverMs = 15_000;

export interface JobTurn {
  readonly workspaceId: string;
  readonly jobs: readonly TakenJob[];
}
export interface JobPlaces {
  readonly all: number;
  readonly free: number;
  /** How many this company has. */
  readonly of: (workspaceId: string) => number;
}

export class Turns {
  readonly #store: JobStore;
  /** Companies that are not active. */
  readonly #passedOver = new Set<string>();
  /** Where it was last. It begins anywhere, so that several processes do not begin with the same one. */
  #last: string = randomUUID();

  constructor(store: JobStore) {
    this.#store = store;
  }

  /** Of the next company that has a waiting job, or nothing if there is none. It can be no job, if others were faster. */
  async take(places: JobPlaces): Promise<JobTurn | undefined> {
    const workspaceId = await this.#next(this.#last);
    if (workspaceId === undefined) {
      return undefined;
    }
    this.#last = workspaceId;
    const another = await this.#next(workspaceId);
    const isAlone = another === undefined || another === workspaceId;
    const share = Math.ceil(places.all * 0.75) - places.of(workspaceId);
    const most = isAlone ? places.free : Math.min(places.free, share);
    return { workspaceId, jobs: most > 0 ? await this.#takeOf(workspaceId, most) : [] };
  }

  async #next(after: string): Promise<string | undefined> {
    let last = after;
    for (let left = this.#passedOver.size; left >= 0; left -= 1) {
      const next = await this.#store.nextWorkspace(last);
      if (next === undefined || !this.#passedOver.has(next)) {
        return next;
      }
      last = next;
    }
    return undefined;
  }

  async #takeOf(workspaceId: string, most: number): Promise<readonly TakenJob[]> {
    try {
      return await this.#store.take(workspaceId, most);
    } catch (error) {
      if (!isOfWorkspace(error)) {
        throw error;
      }
      this.#passedOver.add(workspaceId);
      setTimeout(() => this.#passedOver.delete(workspaceId), passedOverMs).unref();
      return [];
    }
  }
}

/** Such as "workspace.unavailable": the company is not active, and the database answers. */
const isOfWorkspace = (error: unknown) =>
  error instanceof Error && "code" in error && String(error.code).startsWith("workspace.");
