// Several closed processes beside each other. Each has the records of one workspace at a time, so with many workspaces most of the
// time goes into starting processes, and one alone would let the computer wait.
import { availableParallelism } from "node:os";
import type { ClosedCode } from "./closed-process.ts";

const mostProcesses = 4;
/** What each can take. */
const processBytes = 512_000_000;

/** On a small server the older release runs beside, so half of what is free stays free. */
export const processesAtOnce = (processors = availableParallelism(), freeBytes = process.availableMemory()): number =>
  Math.max(1, Math.min(mostProcesses, processors, Math.floor(freeBytes / 2 / processBytes)));

interface Worker {
  readonly code: ClosedCode;
  workspaceId?: string;
  /** Never rejects. */
  running?: Promise<void> | undefined;
}

export class CodeWorkers {
  readonly #open: () => Promise<ClosedCode>;
  readonly #most: number;
  readonly #workers: Worker[] = [];
  #failed: { readonly error: unknown } | undefined;

  /** `first` is open already. Another one is opened only when there is a second workspace while the first one is at work. */
  constructor(first: ClosedCode, open: () => Promise<ClosedCode>, most = processesAtOnce()) {
    this.#workers.push({ code: first });
    this.#open = open;
    this.#most = most;
  }

  /**
   * Comes back as soon as a process has begun with this work, so whoever finds records never runs far ahead. The work of one
   * workspace comes one after the other. Throws what an earlier work threw.
   */
  async give(workspaceId: string, work: (code: ClosedCode) => Promise<void>): Promise<void> {
    for (;;) {
      if (this.#failed !== undefined) {
        throw this.#failed.error;
      }
      const own = this.#workers.find((one) => one.running !== undefined && one.workspaceId === workspaceId);
      if (own !== undefined) {
        await own.running;
        continue;
      }
      const free = this.#workers.filter(({ running }) => running === undefined);
      const worker = free.find((one) => one.workspaceId === workspaceId) ?? free[0];
      if (worker !== undefined) {
        this.#begin(worker, workspaceId, work);
        return;
      }
      if (this.#workers.length < this.#most) {
        this.#workers.push({ code: await this.#open() });
      } else {
        await Promise.race(this.#workers.map(({ running }) => running));
      }
    }
  }

  #begin(worker: Worker, workspaceId: string, work: (code: ClosedCode) => Promise<void>): void {
    worker.workspaceId = workspaceId;
    worker.running = work(worker.code)
      .catch((error: unknown) => {
        this.#failed ??= { error };
        this.close(); // What the others work out is not saved any more.
      })
      .finally(() => {
        worker.running = undefined;
      });
  }

  /** Waits for all of them, and throws what the first one threw. */
  async settle(): Promise<void> {
    await Promise.all(this.#workers.map(({ running }) => running));
    if (this.#failed !== undefined) {
      throw this.#failed.error;
    }
  }

  hasPrinted(): boolean {
    return this.#workers.some(({ code }) => code.hasPrinted());
  }

  close(): void {
    for (const { code } of this.#workers) {
      code.close();
    }
  }
}
