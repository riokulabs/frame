// Writes down what each test of an author sent, what came, and what is stored at its end (RFC 33 rule 28). It runs in the
// process of the tests.
import type { AnswerHeard, AskedCall } from "../app/app.ts";
import type { StoredTable } from "../stored.ts";

export interface WrittenCall extends AskedCall {
  readonly owner?: string | undefined;
  readonly came: unknown;
}
export interface Written {
  readonly calls: readonly WrittenCall[];
  readonly stored: readonly StoredTable[];
  /** Why something of it is missing. `mixed`: two calls ran at once, so there is nothing. `failed`: there are no rows. */
  readonly lacks?: "mixed" | "failed";
}

/** Names the variable that says that somebody compares. */
export const comparedVariable = "APP_TEST_COMPARED";

type Look = Extract<AnswerHeard, { is: "begun" }>["look"];
interface Record {
  readonly calls: { asked: WrittenCall }[];
  readonly looks: Map<string, Look>;
  running: number;
  /** Two calls were under way at once. Who wins may differ, so nothing of this test counts. */
  isMixed: boolean;
}

/** As it is now: a test can change it later. What is no JSON is only named. */
function copyOf(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value) ?? "null");
  } catch {
    return "[no JSON]";
  }
}

export class Recorder {
  /** By the full name. Two tests with one name at the same moment cannot be told apart. */
  readonly #tests = new Map<string, Record>();
  /** Two calls once ran at the same moment there, so what it holds since then may differ. */
  readonly #mixed = new Set<string>();
  readonly #running = new Map<number, { readonly test: Record; readonly entry: { asked: WrittenCall } }>();

  begin(test: string): void {
    const other = this.#tests.get(test);
    if (other === undefined) {
      this.#tests.set(test, { calls: [], looks: new Map(), running: 0, isMixed: false });
    } else {
      other.isMixed = true;
    }
  }

  /** `test` is absent for a call outside every test, and that one is not compared. */
  hear(heard: AnswerHeard, test: string | undefined): void {
    if (heard.is === "over") {
      const running = this.#running.get(heard.call);
      if (running !== undefined) {
        this.#running.delete(heard.call);
        running.test.running -= 1;
        running.entry.asked = { ...running.entry.asked, came: copyOf(heard.came) };
      }
      return;
    }
    const record = test === undefined ? undefined : this.#tests.get(test);
    if (record === undefined) {
      return;
    }
    const { kind, name, owner, sent } = heard.asked;
    const entry = { asked: { kind, name, owner, sent: copyOf(sent), came: null } };
    record.isMixed ||= record.running > 0 || this.#mixed.has(heard.workspace);
    record.running += 1;
    record.calls.push(entry);
    record.looks.set(heard.workspace, heard.look);
    this.#running.set(heard.call, { test: record, entry });
  }

  /** Nothing for a test without a call. One with two at once, or with one that is not over, is only named. */
  async end(test: string): Promise<Written | undefined> {
    const record = this.#tests.get(test);
    this.#tests.delete(test);
    if (record === undefined || record.calls.length === 0) {
      return undefined;
    }
    if (record.isMixed || record.running > 0) {
      for (const workspace of record.looks.keys()) {
        this.#mixed.add(workspace);
      }
      return { calls: [], stored: [], lacks: "mixed" };
    }
    const stored: StoredTable[] = [];
    for (const look of record.looks.values()) {
      stored.push(...(await look()));
    }
    return { calls: record.calls.map(({ asked }) => asked), stored };
  }
}
