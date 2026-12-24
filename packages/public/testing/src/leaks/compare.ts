// Finds what one workspace can tell of the other, in one round of the leak test (RFC 33 rules 31, 34, 38, 39 and 43).
import { isDeepStrictEqual } from "node:util";
import { type Both, isSteady, timesAgain } from "../again.ts";
import type { OutsideCall } from "../guard/guard.ts";
import type { TestReport } from "../run-report/run-report.ts";
import { type Asked, nameOf, type Step, type Told } from "./told.ts";
import { type BothWorlds, type Lost, type Round, runBoth, type Server } from "./two-worlds.ts";

/** The answers differ, or this changed rows of the other workspace. */
export type FoundLeak = { readonly step: Step } & (
  | { readonly full: unknown; readonly empty: unknown }
  | { readonly changed: string }
);
export interface RoundResult {
  readonly round: Round;
  readonly leaks: readonly FoundLeak[];
  readonly untested: TestReport["untested"];
  readonly told: readonly Told[];
  readonly outside: readonly OutsideCall[];
  /** Why the round is not whole, if it is about no action. */
  readonly broken?: string;
}

const mostSkipped = 10;

const askedIn = (told: readonly Told[]) =>
  new Map(told.flatMap((one) => ("asked" in one ? [[nameOf(one.asked.step), one.asked] as const] : [])));
type AskedIn = ReadonlyMap<string, Asked>;

/** Without the actions that end a process or have no answer. Each of them is named. */
async function wholeRound(first: Round, server: Server) {
  const lost: Lost[] = [];
  const outside: OutsideCall[] = [];
  for (;;) {
    const round = { ...first, skipped: [...first.skipped, ...lost.map(({ at }) => at)] };
    const worlds = await runBoth(round, server);
    outside.push(...worlds.full.outside, ...worlds.empty.outside);
    const now = worlds.full.lost ?? worlds.empty.lost;
    if (now === undefined) {
      return { round, worlds, lost, outside };
    }
    if (now.at === "" || round.skipped.includes(now.at) || lost.length === mostSkipped) {
      return { round, worlds, lost, outside, broken: now.why };
    }
    lost.push(now);
  }
}

const bothOf = (name: string, full: AskedIn, empty: AskedIn): Both => ({
  one: full.get(name)?.answer,
  other: empty.get(name)?.answer,
});

export async function compareWorlds(first: Round, server: Server): Promise<RoundResult> {
  const { round, worlds, lost, outside, broken } = await wholeRound(first, server);
  const { told } = worlds.full;
  const full = askedIn(told);
  const empty = askedIn(worlds.empty.told);
  const untested = [
    ...told.flatMap((one) => ("untested" in one ? [one.untested] : [])),
    ...lost.map(({ at, owner, why }) => ({ owner, name: at, why })),
  ];
  const leaks: FoundLeak[] = [...full.values()].flatMap(({ step, changed }) =>
    changed.map((place) => ({ step, changed: place })),
  );
  const refusedInEmpty = worlds.empty.told.find((one) => "refused" in one);
  const result = { round, told: [...told, ...(refusedInEmpty ? [refusedInEmpty] : [])], outside };
  if (broken !== undefined || !worlds.empty.told.some((one) => "over" in one)) {
    return { ...result, leaks, untested, ...(broken !== undefined && { broken }) };
  }
  const differing = [...full].filter(([name, { answer }]) => !isDeepStrictEqual(answer, empty.get(name)?.answer));
  const again: BothWorlds[] =
    differing.length === 0
      ? []
      : await Promise.all(Array.from({ length: timesAgain }, () => runBoth({ ...round, isAgain: true }, server)));
  const answers = again.map((one) => [askedIn(one.full.told), askedIn(one.empty.told)] as const);
  for (const [name, { step }] of differing) {
    const now = bothOf(name, full, empty);
    if (isSteady([now, ...answers.map(([one, other]) => bothOf(name, one, other))])) {
      leaks.push({ step, full: now.one, empty: now.other });
    } else {
      untested.push({ owner: step.owner, name: step.action, why: "answers differently each time" });
    }
  }
  return { ...result, leaks, untested };
}
