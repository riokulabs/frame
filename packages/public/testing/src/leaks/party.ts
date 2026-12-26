// One workspace of the leak test, with the inputs that are made in it (RFC 33 rules 24, 37 and 40).
import type { ActionAnswer, CatalogAction } from "@unpublished/contracts";
import type { TestClient, TestWorkspace } from "../app/app.ts";
import { type Given, givenBy, late, NoInput, type Records, type Sample, within } from "../inputs/inputs.ts";

export interface Parts {
  readonly workspace: TestWorkspace;
  /** One for the whole run, so that no value comes twice. */
  readonly records: Records;
  readonly samples: ReadonlyMap<string, Sample>;
  readonly limitMs: number;
}

/** The time is over. What still runs can hold locks, so the process has to end. */
export class NoAnswer extends Error {}

export class Party {
  readonly #parts: Parts;
  constructor(parts: Parts) {
    this.#parts = parts;
  }

  get system(): TestClient {
    return this.#parts.workspace.system;
  }

  /** Then nothing else is made up for it. */
  hasSample(action: string): boolean {
    return this.#parts.samples.has(action);
  }

  /** A new one, that nobody used before. */
  async inputFor(action: CatalogAction, needed?: true): Promise<Given> {
    const { workspace, records, samples, limitMs } = this.#parts;
    const sample = samples.get(action.name);
    if (sample !== undefined) {
      return givenBy(sample, workspace, limitMs);
    }
    try {
      return { input: await this.#inTime(records.inputFor(action, needed && "needed")) };
    } catch (error) {
      if (error instanceof NoInput) {
        return { why: error.why };
      }
      throw error;
    }
  }

  /** The ID of a new record. Throws `NoInput`. */
  idIn(collection: string): Promise<string> {
    return this.#inTime(this.#parts.records.make(collection));
  }

  /** Without the number of the request that a failure can have. It is random, and says nothing of anybody. */
  async answerOf(client: TestClient, action: string, input: unknown): Promise<ActionAnswer> {
    const answer = await this.#inTime(client.tryRun(action, input));
    if (answer.ok) {
      this.#parts.records.done(action);
      return answer;
    }
    const { request: _, ...failure } = answer;
    return failure;
  }

  async #inTime<T>(work: Promise<T>): Promise<T> {
    const done = await within(this.#parts.limitMs, work);
    if (done === late) {
      throw new NoAnswer();
    }
    return done;
  }
}
