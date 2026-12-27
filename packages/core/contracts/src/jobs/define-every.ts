// How an author defines work at fixed times. It is a job that nobody starts: the framework does, once for each time and company.
import type { NoRounds, Rounds } from "../amounts/amounts.ts";
import { copyWith } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";
import type { JobCode, JobDefinition, JobInput, JobWrites } from "./define-job.ts";

type NoInput = Record<never, never>;

/** For which times a run stands. The two differ if some were missed, such as while no server ran. The same in each try. */
export interface DueTimes {
  /** Such as "2026-12-26T07:00:00.000Z". */
  readonly first: string;
  readonly last: string;
}

/** What the code of work at fixed times gets: what every job gets, and `due` in place of an input. */
export type EveryInput<R extends Rounds = NoRounds, W extends JobWrites = undefined> = Omit<
  JobInput<NoInput, R, W>,
  "input" | "can"
> & { readonly due: DueTimes };

export interface EveryCode<R extends Rounds = NoRounds, W extends JobWrites = undefined>
  extends Omit<JobCode<NoInput, R, W>, "input" | "upTo" | "runsAs" | "run"> {
  /** The role of the app with whose rights it runs, because no person starts it. */
  readonly runsAs: string;
  /** The zone of the times, such as "Europe/Berlin". Without it, they are in UTC. */
  readonly zone?: string;
  /** What it returns is not used. */
  run(given: EveryInput<R, W>): unknown;
}

/** What `every` returns. `later` does not take it, because it starts by itself. */
export interface EveryDefinition extends Omit<JobDefinition<NoInput>, "times"> {
  readonly times: string | readonly string[];
  readonly zone?: string;
}

/**
 * Work at fixed times, in each company: "15 minutes", "6 hours", "day at 08:00", "monday at 08:00", "weekday at 08:00",
 * "month on 1 at 08:00", "month on the last day at 23:00", or a list of them. Each time has one run, with any number of servers.
 * What comes while a run goes on is left out.
 *
 *     export const reminders = every("day at 08:00", "invoice.findLate", {
 *       runsAs: "reminders",
 *       zone: "Europe/Berlin",
 *       async run({ data, later }) {
 *         for await (const { id } of data.invoice.each({ where: { status: "late" } })) later(remind, { invoice: id });
 *       },
 *     });
 */
export function every<const R extends Rounds = NoRounds, const W extends JobWrites = undefined>(
  times: string | readonly string[],
  name: string,
  code: EveryCode<R, W>,
): EveryDefinition {
  return noteDefinition("job", name, copyWith(code, { kind: "job", name, times }) as unknown as EveryDefinition);
}
