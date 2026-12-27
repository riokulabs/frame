// What each of several processes gets of what was set for all of them, and of the memory.
import { totalmem } from "node:os";
import { getHeapStatistics } from "node:v8";
import { type CoreRead, variableOf } from "@unpublished/kernel";

export interface ProcessesProblem {
  readonly code: "settings.invalid_value" | "processes.too_little_memory";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
interface Refused {
  readonly ok: false;
  readonly problem: ProcessesProblem;
}
/** Variables of the environment, by their names. */
type Variables = Readonly<Record<string, string>>;

const placeOf = (setting: string) => `settings["core"]["${setting}"]`;

/** With fewer, a process could not work: one connection waits for another, and requests are refused though little is to do. */
const divided = [
  { setting: "databaseConnections", fewest: 3, what: "connections to the database" },
  { setting: "jobPlaces", fewest: 0, what: "places for jobs" },
  { setting: "requestsAtOnce", fewest: 10, what: "requests at once" },
] as const;

/** What is left over goes to the first ones, one each. */
const shareOf = (total: number, count: number, index: number): number =>
  Math.floor(total / count) + (index < total % count ? 1 : 0);

/**
 * For each process, the settings that differ from those of the whole start. They win over every other place. One that nobody
 * has set keeps its usual value in each process.
 */
export function shareSettings(
  { core, isSet }: Pick<Extract<CoreRead, { ok: true }>, "core" | "isSet">,
  count: number,
): { readonly ok: true; readonly variables: readonly Variables[] } | Refused {
  const set = divided
    .filter(({ setting }) => isSet(setting))
    .map((one) => ({ ...one, total: core.get<number>(one.setting) }));
  const tooFew = set.find(({ total, fewest }) => total < fewest * count);
  if (tooFew !== undefined) {
    const { setting, total, fewest, what } = tooFew;
    const problem: ProcessesProblem = {
      code: "settings.invalid_value",
      message: `"${setting}" of core is ${total}, and that is for all ${count} processes together. Each needs ${fewest} ${what} at least.`,
      where: [placeOf(setting)],
      fix: `write ${fewest * count} or more for "${setting}", or fewer "processes".`,
    };
    return { ok: false, problem };
  }
  const variables = Array.from({ length: count }, (_, index) =>
    Object.fromEntries(
      set.map(({ setting, total }) => [variableOf("core", setting), String(shareOf(total, count, index))]),
    ),
  );
  return { ok: true, variables };
}

const megabyte = 1024 * 1024;
/** In megabytes. What stands outside of the heap: Node.js itself, and in the others three passwords that are checked at once. */
const [ofFirst, outsideHeap, smallestHeap] = [64, 224, 128];

const namesHeap = /--max[-_]old[-_]space[-_]size/;

/** In bytes: what the container may use, or what the computer has. */
const memory = (): number => Math.min(totalmem(), process.constrainedMemory() || Number.POSITIVE_INFINITY);

/**
 * The options of Node.js for each process. All heaps together have to fit into the memory: by itself, each process takes
 * the whole of it for its own.
 */
export function heapFor(count: number): { readonly ok: true; readonly options: readonly string[] } | Refused {
  if (namesHeap.test([...process.execArgv, process.env["NODE_OPTIONS"]].join(" "))) {
    return { ok: true, options: [] };
  }
  const total = Math.floor(memory() / megabyte);
  const heap = Math.floor((total - ofFirst) / count) - outsideHeap;
  if (heap < smallestHeap) {
    const fitting = Math.max(1, Math.floor((total - ofFirst) / (outsideHeap + smallestHeap)));
    const needed = ofFirst + count * (outsideHeap + smallestHeap);
    const problem: ProcessesProblem = {
      code: "processes.too_little_memory",
      message: `${count} processes need ${needed} MB of memory, and there are ${total} MB.`,
      where: [placeOf("processes")],
      fix: `write ${fitting} for "processes", or give the app more memory.`,
    };
    return { ok: false, problem };
  }
  const usual = getHeapStatistics().heap_size_limit / megabyte;
  return { ok: true, options: heap < usual ? [`--max-old-space-size=${heap}`] : [] };
}
