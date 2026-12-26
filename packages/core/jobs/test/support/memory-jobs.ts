// A table of jobs in memory, and a worker on it whose clock only the test moves.
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { HeldJob, JobStore, TakenBack, TakenJob } from "@unpublished/database";
import { type FailedTry, type SaveEnd, Worker, type WorkerOptions } from "@unpublished/jobs";

export interface Row {
  readonly workspaceId: string;
  readonly id: string;
  readonly name: string;
  readonly firstDue: number;
  state: "later" | "waiting" | "running" | "parked" | "failed";
  at: number;
  try: number;
  lost: number;
  token?: string;
  code?: string;
}

const heldMs = 60_000;
const dayMs = 86_400_000;
const mostInOneStep = 500;

export class MemoryJobs implements JobStore {
  now = 0;
  rows: Row[] = [];
  /** What each question ends with, as long as it is set. */
  trouble: Error | undefined;
  /** Of each of these, the next answer gets lost: what was asked for is done, and nobody hears of it. */
  readonly unheard = new Set<"again" | "isFailed">();
  /** How often a process asked whether its own try has failed. */
  doubts = 0;
  readonly inactive = new Set<string>();
  /** For which companies jobs were asked for. */
  readonly asked: string[] = [];
  /** The names that a process said it knows, with the time. */
  readonly names = new Map<string, number>();
  /** How often anybody looked for a job. */
  looks = 0;
  #tokens = 0;
  #made = 0;

  add(workspaceId: string, count = 1, name = "ticket.confirm"): void {
    for (let left = count; left > 0; left -= 1) {
      this.#made += 1;
      const id = `${workspaceId}-${this.#made}`;
      this.rows.push({ workspaceId, id, name, firstDue: this.now, state: "waiting", at: this.now, try: 0, lost: 0 });
    }
  }

  async nextWorkspace(after: string) {
    this.looks += 1;
    this.#answer();
    if (after === "") {
      throw new TypeError("PostgreSQL refuses this: an empty text is no ID.");
    }
    const waiting = this.rows.filter(({ state }) => state === "waiting").map(({ workspaceId }) => workspaceId);
    const inOrder = [...new Set(waiting)].sort();
    return inOrder.find((id) => id > after) ?? inOrder[0];
  }

  async take(workspaceId: string, most: number): Promise<TakenJob[]> {
    this.#answer();
    this.asked.push(workspaceId);
    if (this.inactive.has(workspaceId)) {
      throw Object.assign(new Error("It is not active."), { code: "workspace.unavailable" });
    }
    const ours = this.rows.filter((row) => row.state === "waiting" && row.workspaceId === workspaceId);
    this.#tokens += 1;
    return ours.slice(0, Math.min(most, 4)).map((row) => {
      const token = `token-${this.#tokens}`;
      Object.assign(row, { state: "running", token, try: row.try + 1, at: this.now + heldMs });
      const { id, name, try: count } = row;
      return {
        workspaceId,
        id,
        name,
        token,
        try: count,
        input: {},
        asker: {},
        request: "r",
        sinceDueMs: this.now - row.firstDue,
      };
    });
  }

  async keep(jobs: readonly HeldJob[]) {
    this.#answer();
    return jobs.filter((job) => !this.#change(job, { state: "running", at: this.now + heldMs, token: job.token }));
  }
  async done(job: HeldJob) {
    this.#answer();
    const count = this.rows.length;
    this.rows = this.rows.filter((row) => !this.#isHeld(row, job));
    return this.rows.length < count;
  }
  async again(job: HeldJob, code: string, afterMs: number) {
    this.#answer();
    return this.#heard(
      "again",
      this.#change(job, { state: "later", at: this.now + afterMs, code, lost: 0, token: job.token }),
    );
  }
  async putBack(job: HeldJob, afterMs: number) {
    this.#answer();
    const row = this.rows.find((one) => this.#isHeld(one, job));
    const state = afterMs === 0 ? "waiting" : "later";
    return this.#change(job, { state, at: this.now + afterMs, try: (row?.try ?? 0) - 1 });
  }
  async fail(job: HeldJob, code: string) {
    this.#answer();
    return this.#change(job, { state: "failed", at: this.now, code, token: job.token });
  }
  async isFailed(job: HeldJob) {
    this.#answer();
    this.doubts += 1;
    return this.#heard(
      "isFailed",
      this.rows.some((row) => row.id === job.id && row.state !== "running" && row.token === job.token),
    );
  }
  async lose(job: HeldJob) {
    this.#answer();
    const row = this.rows.find((one) => this.#isHeld(one, job));
    if (row === undefined) {
      return undefined;
    }
    const lost = row.lost + 1;
    const [state, count] = lost < 3 ? (["waiting", row.try - 1] as const) : (["failed", row.try] as const);
    this.#change(job, { state, at: this.now, lost, try: count });
    return state;
  }
  async park(job: HeldJob) {
    this.#answer();
    const row = this.rows.find((one) => this.#isHeld(one, job));
    return this.#change(job, { state: "parked", at: this.now, try: (row?.try ?? 0) - 1 });
  }
  async wakeParked(names: readonly string[]) {
    this.#answer();
    const isKnown = ({ state, name }: Row) => state === "parked" && names.includes(name);
    const known = this.rows.filter(isKnown).slice(0, mostInOneStep);
    for (const row of known) {
      row.state = "waiting";
    }
    return { woken: known.length, passedOver: false };
  }
  async noteNames(names: readonly string[]) {
    this.#answer();
    for (const name of names) {
      this.names.set(name, this.now);
    }
  }
  async failParked(): Promise<TakenBack[]> {
    this.#answer();
    const isOld = (at: number) => at <= this.now - dayMs;
    const over = this.rows.filter(
      ({ state, at, name }) =>
        state === "parked" && isOld(at) && isOld(this.names.get(name) ?? Number.NEGATIVE_INFINITY),
    );
    return over.map((row) => {
      Object.assign(row, { state: "failed", at: this.now, code: "job.handler_missing" });
      const { workspaceId, id, name, try: count } = row;
      return { workspaceId, id, name, try: count, state: "failed" };
    });
  }
  /** How many old counts each call removes. */
  oldCounts: number[] = [];
  async removeCounts() {
    this.#answer();
    return this.oldCounts.shift() ?? 0;
  }
  async removeFailed() {
    this.#answer();
    const isOver = ({ state, at }: Row) => state === "failed" && at <= this.now - 30 * dayMs;
    const over = this.rows.filter(isOver).slice(0, 1_000);
    this.rows = this.rows.filter((row) => !over.includes(row));
    return over.length;
  }
  async wakeDue() {
    this.#answer();
    const due = this.rows.filter(({ state, at }) => state === "later" && at <= this.now);
    for (const row of due) {
      row.state = "waiting";
    }
    return due.length;
  }
  async takeBack(): Promise<TakenBack[]> {
    this.#answer();
    const silent = this.rows.filter(({ state, at }) => state === "running" && at <= this.now);
    return silent.map((row) => {
      const state = row.lost + 1 < 3 ? "waiting" : "failed";
      delete row.token;
      Object.assign(row, { state, at: this.now, lost: row.lost + 1 });
      const { workspaceId, id, name, try: count } = row;
      return { workspaceId, id, name, try: count, state };
    });
  }

  #answer(): void {
    if (this.trouble !== undefined) {
      throw this.trouble;
    }
  }
  #heard(name: "again" | "isFailed", answer: boolean): boolean {
    if (this.unheard.delete(name)) {
      throw new Error("The connection was cut.");
    }
    return answer;
  }
  #isHeld = (row: Row, job: HeldJob) => row.id === job.id && row.state === "running" && row.token === job.token;
  #change(job: HeldJob, change: Partial<Row>): boolean {
    const row = this.rows.find((one) => this.#isHeld(one, job));
    if (row === undefined) {
      return false;
    }
    delete row.token;
    Object.assign(row, change);
    return true;
  }
}

const step = 100;

/** A worker that runs. `pass` moves the time, and all that is due by then happens. */
export async function working(
  t: TestContext,
  store: MemoryJobs,
  {
    run,
    before,
    ...options
  }: Omit<Partial<WorkerOptions>, "run"> & {
    /** What happens before the code of a job begins. */
    readonly before?: () => void;
    /** The code of each job. A function that it gives saves its end. */
    readonly run: (job: TakenJob, signal: AbortSignal) => unknown;
  },
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const failed: FailedTry[] = [];
  const troubles: unknown[] = [];
  const unknown: string[] = [];
  /** The name and the number of each entry about jobs that a stop broke off. */
  const brokenOff: [name: string, count: number][] = [];
  const made = (others: Partial<WorkerOptions> = {}) =>
    new Worker({
      store,
      places: 5,
      jobs: new Map([["ticket.confirm", { until: { tries: 10 } }]]),
      onFailedTry: (one) => failed.push(one),
      async run(job, signal, begins) {
        before?.();
        begins();
        const save = await run(job, signal);
        return typeof save === "function" ? (save as SaveEnd) : undefined;
      },
      onUnknown: (name) => unknown.push(name),
      onBrokenOff: (...one) => brokenOff.push(one),
      onTrouble: (error) => troubles.push(error),
      random: () => 0,
      now: () => store.now,
      ...options,
      ...others,
    });
  const worker = made();
  const settle = async () => {
    for (let turns = 0; turns < 3; turns += 1) {
      await setImmediate();
    }
  };
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= step) {
      store.now += step;
      t.mock.timers.tick(step);
      await settle();
    }
  };
  worker.start();
  await settle();
  /** Another process of the same app. */
  const beside = (runs: WorkerOptions["run"]) => made({ run: runs }).start();
  return { worker, failed, troubles, unknown, brokenOff, pass, beside, made };
}
