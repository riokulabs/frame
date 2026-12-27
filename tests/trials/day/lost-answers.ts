// Changes whose answer got lost, and which of the attempts had saved them. Only the history can tell, so they wait for the end.
import type { HistoryEntry, RequestKind } from "../support/lists.ts";
import type { Rows } from "./rows.ts";

/** What a fault has to meet, so that the trial shows something. */
export interface AnswerHits {
  /** Broken off before the change was saved. */
  notSaved: number;
  /** Saved, and whoever asked for it heard nothing. Apart, because each of them can be done twice in its own way. */
  newLost: number;
  changeLost: number;
  paymentLost: number;
  /** A try that was given up can save late in such a fault, so nobody can say which of them it was. It is no hit. */
  eitherOne: number;
}
export interface LostAnswer {
  readonly request: string;
  readonly kind: RequestKind;
  /** When the attempt that heard nothing was over, and when the next one was sent. */
  readonly endedAt: number;
  readonly nextAt: number;
  readonly savesLate: boolean;
}

/** How far the clock of an app may be from the one of this computer. It works out the time from that of the database. */
const clockDifference = 500;
const keyOf = (record: string, version: number) => `${record} ${version}`;

const lostBy = (kind: RequestKind): "newLost" | "changeLost" | "paymentLost" => {
  if (kind === "invoice.pay") {
    return "paymentLost";
  }
  return kind === "customer.change" || kind === "invoice.send" ? "changeLost" : "newLost";
};

export class LostAnswers {
  readonly hits: AnswerHits = { notSaved: 0, newLost: 0, changeLost: 0, paymentLost: 0, eitherOne: 0 };
  readonly #waiting = new Map<string, LostAnswer>();
  readonly #rows: Rows;

  constructor(rows: Rows) {
    this.#rows = rows;
  }

  add(record: string, version: number, lost: LostAnswer): void {
    this.#waiting.set(keyOf(record, version), lost);
  }

  /** Passes the history on, and looks at each entry on the way. */
  *watching(history: Iterable<HistoryEntry>): Iterable<HistoryEntry> {
    for (const entry of history) {
      const lost = this.#waiting.size === 0 ? undefined : this.#waiting.get(keyOf(entry.record, entry.version));
      if (lost !== undefined) {
        this.#look(lost, entry.at);
      }
      yield entry;
    }
  }

  #look({ request, kind, endedAt, nextAt, savesLate }: LostAnswer, savedAt: number): void {
    if (savedAt <= endedAt + clockDifference) {
      this.hits[lostBy(kind)] += 1;
    } else if (savesLate) {
      this.hits.eitherOne += 1;
    } else if (savedAt >= nextAt - clockDifference) {
      this.hits.notSaved += 1;
    } else {
      const what = `${request} was saved after its broken attempt and before the next one`;
      this.#rows.wrong("the lists fit together", savedAt, what);
    }
  }
}
