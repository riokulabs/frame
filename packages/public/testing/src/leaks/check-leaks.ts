// Whether one workspace can tell what another one has (RFC 33 rules 37 to 45).
import { join, resolve } from "node:path";
import { safeText } from "@unpublished/contracts";
import { allSetups, withOwnSetups } from "../app/app.ts";
import { lookAt, noSetup, notEmpty, outsideSays, placeOf, secretsOf } from "../conformance/conformance.ts";
import type { Side } from "../inputs/inputs.ts";
import { isObject } from "../promises/promises.ts";
import {
  type Difference,
  type Leak,
  makeTestReport,
  type OfApp,
  ofOther,
  placeOfDifference,
  type RunFacts,
  type TestReport,
} from "../run-report/run-report.ts";
import { compareWorlds, type FoundLeak, type RoundResult } from "./compare.ts";
import type { Step } from "./told.ts";

const sides: readonly Side[] = ["Acme", "Birch"];
const otherOf = (side: Side): Side => (side === "Acme" ? "Birch" : "Acme");

/** Each value is told by whose it is. Their names are those of the definition, but in a sample anything can stand. */
function sentOf({ sent }: Step, asker: Side): unknown {
  const [own, other] = [ofOther[asker], ofOther[otherOf(asker)]];
  if (sent === undefined || !isObject(sent.input)) {
    return sent?.ofOther === "all" ? other : own;
  }
  const { input, ofOther: names } = sent;
  return Object.fromEntries(
    Object.keys(input).map((name) => [name, names === "all" || names.includes(name) ? other : own]),
  );
}

const whoIs = { system: "the system", member: "a member with every role", sample: "the member of its sample" } as const;
const whereOf = ({ owner, action }: Step) => [`${owner}: actions["${action}"]`];

function leakOf(leak: FoundLeak, asker: Side): Leak {
  const { step } = leak;
  const other = otherOf(asker);
  const shown = safeText(step.action);
  const says =
    "changed" in leak
      ? `${shown} changes what ${other} has, when ${whoIs[step.by]} asks in ${asker}.`
      : `${shown} answers ${whoIs[step.by]} in ${asker} in another way when ${other} has records.`;
  return {
    ...{ code: "leak.found", owner: step.owner, name: step.action, says, sent: sentOf(step, asker) },
    differsAt: "changed" in leak ? leak.changed : placeOfDifference(leak.full, leak.empty),
    ...{ where: whereOf(step), fix: "ask only for records of the own workspace, and keep none of them in memory." },
  };
}

/** The same mistake shows in many requests. One for each action and place is told, the first one. */
function leaksIn(rounds: readonly RoundResult[]): readonly Leak[] {
  const found = new Map<string, Leak>();
  for (const { leaks, round } of rounds) {
    for (const leak of leaks) {
      const one = leakOf(leak, round.asker);
      const key = JSON.stringify([one.name, "changed" in leak, one.differsAt]);
      if (!found.has(key)) {
        found.set(key, one);
      }
    }
  }
  return [...found.values()];
}

function onlyOnce<T>(all: readonly T[]): readonly T[] {
  return [...new Map(all.map((one) => [JSON.stringify(one), one])).values()];
}

const untestedProblem = ({ owner, name, why }: TestReport["untested"][number]): Difference => ({
  ...{ code: "leak.untested", owner, name, says: `${safeText(name)} was not tried: ${why}.` },
  ...{ where: [`${owner}: actions["${name}"]`], fix: "give a sample for it with which it succeeds, in samples.ts." },
});

/** What stopped a round, or stands in the way of one. */
function problemsIn(rounds: readonly RoundResult[], app: string): readonly (Difference | OfApp)[] {
  return rounds.flatMap(({ told, broken, outside }): (Difference | OfApp)[] => [
    ...told.flatMap((one) => ("samples" in one ? one.samples : [])),
    ...told.flatMap((one): (Difference | OfApp)[] => {
      if (!("refused" in one)) {
        return [];
      }
      const { error, problems } = one.refused;
      return problems.length > 0
        ? problems.map((problem) => ({ problem }))
        : [stopped(`The run failed with ${safeText(error)}`)];
    }),
    ...(broken === undefined ? [] : [stopped(`The process of the app was lost: ${broken}.`)]),
    ...outside.map(
      (call): Difference => ({
        ...{ code: "test.outside_call", says: `${outsideSays[call.what]}.`, where: [placeOf(call, app)] },
        fix: "put a plugin in its place that gives the answer without a network.",
      }),
    ),
  ]);
}
const stopped = (says: string): Difference => ({
  ...{ code: "leak.untested", says, where: ["app.config.json"] },
  fix: "find out what ends the process, or what it waits for.",
});

/** It is not offered, and not counted (rule 25). */
const isUnknown = (answer: unknown) => isObject(answer) && answer["code"] === "action.unknown";

function countsIn(rounds: readonly RoundResult[]): TestReport["tried"] {
  const [collections, relations, actions] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let requests = 0;
  for (const one of rounds.flatMap(({ told }) => told)) {
    if ("tried" in one) {
      "action" in one.tried ? actions.add(one.tried.action) : collections.add(one.tried.collection);
    } else if ("asked" in one && one.asked.step.sent !== undefined && !isUnknown(one.asked.answer)) {
      requests += 1;
      relations.add(one.asked.step.relation ?? "");
    }
  }
  relations.delete("");
  return { collections: collections.size, relations: relations.size, actions: actions.size, requests };
}

/** The one of `APP_TEST_SETUP`, counted from 1, and otherwise the first. */
const placeIn = ({ APP_TEST_SETUP: place = "1" }: NodeJS.ProcessEnv) => place;

/** With another limit only in our own tests. */
export async function checkLeaksWithin(folder: string, tests: string, limitMs: number): Promise<TestReport> {
  const environment = withOwnSetups(folder, process.env);
  const options = allSetups(environment);
  const place = placeIn(environment);
  const chosen = options[Number(place) - 1];
  const secrets = [...options.flatMap(({ password }) => password?.reveal() ?? []), ...secretsOf(folder, process.env)];
  const nothing = { collections: 0, relations: 0, actions: 0, requests: 0 };
  const without = (setups: RunFacts["setups"], found: readonly Difference[]) =>
    makeTestReport({ ...{ test: "leaks", tried: nothing, untested: [], setups, found, secrets } });
  if (chosen === undefined) {
    return without([], [noSetup]);
  }
  const { setup, place: server, isUsed } = await lookAt(chosen, { ...environment, APP_TEST_SETUP: place });
  if (server === undefined) {
    return without([setup], isUsed ? [notEmpty] : []);
  }
  const rounds = await Promise.all(
    sides.map((asker) => compareWorlds({ folder, tests, asker, skipped: [], limitMs }, server)),
  );
  const untested = onlyOnce(rounds.flatMap((one) => one.untested));
  return makeTestReport({
    ...{ test: "leaks", tried: countsIn(rounds), untested, setups: [setup], secrets },
    routesNotTried: Math.max(0, ...rounds.flatMap(({ told }) => told.map((one) => ("routes" in one ? one.routes : 0)))),
    found: [...leaksIn(rounds), ...untested.map(untestedProblem), ...onlyOnce(problemsIn(rounds, folder))],
  });
}

/**
 * Asks each action of the app twice: while another workspace is empty, and while it is full. If the answers differ, one
 * customer can tell what another one has. `tests` is the folder with `samples.ts`: `tests/` of the app, unless you name
 * another one.
 */
export function checkLeaks(folder: string, options: { readonly tests?: string } = {}): Promise<TestReport> {
  const app = resolve(folder);
  return checkLeaksWithin(app, resolve(options.tests ?? join(app, "tests")), 10_000);
}
