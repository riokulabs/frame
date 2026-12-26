// What a running app says of itself, as the command `state` believes it: text from another program, of which only the known
// parts in their right form count (RFC 30 rules 32 to 38 and 46).
import { type AppState, type StatePart, safeText } from "@unpublished/contracts";

type Status = StatePart["status"];
type Schedule = { name: string; code: string; since: string; workspaces: number };
export type Part = { status: Status; since?: string; fix?: string };
export type Shown = {
  status: Status;
  /** The name of its socket in `.run`. Absent if no process runs, and the command looked itself. */
  socket?: string;
  release?: string;
  database?: Part & { engine?: string; code?: string };
  jobs?: Part & { oldestSeconds?: number; failed?: number; schedules?: Schedule[] };
  log?: Part & { dropped?: number };
  numbers?: Part & { sending?: boolean };
};

type Values = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStatus = (value: unknown): value is Status => value === "ok" || value === "problem" || value === "unknown";
const mostText = 500;

/** Those of `names` that have this type, and nothing else of what was said. */
function only<Name extends string, Value>(
  from: Values,
  names: readonly Name[],
  isRight: (value: unknown) => value is Value,
): Partial<Record<Name, Value>> {
  const found = names.flatMap((name) => {
    const value = from[name];
    return isRight(value) ? [[name, value] as const] : [];
  });
  return Object.fromEntries(found) as Partial<Record<Name, Value>>;
}
const isText = (value: unknown): value is string => typeof value === "string" && value.length <= mostText;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";

function partIn(value: unknown): { readonly part: Part; readonly rest: Values } | undefined {
  if (!isObject(value) || !isStatus(value["status"])) {
    return undefined;
  }
  return { part: { status: value["status"], ...only(value, ["since", "fix"], isText) }, rest: value };
}

function schedulesIn(value: unknown): Schedule[] {
  return (Array.isArray(value) ? value.slice(0, 20) : []).flatMap((one: unknown) => {
    if (!isObject(one)) {
      return [];
    }
    const { name, code, since, workspaces } = one;
    return isText(name) && isText(code) && isText(since) && isCount(workspaces)
      ? [{ name, code, since, workspaces }]
      : [];
  });
}

/** Nothing if it is no state of an app. */
export function stateIn(said: string): Shown | undefined {
  let value: unknown;
  try {
    value = JSON.parse(said);
  } catch {
    return undefined;
  }
  const whole = partIn(value);
  if (whole === undefined || !isText(whole.rest["release"])) {
    return undefined;
  }
  const part = <Name extends keyof AppState>(name: Name) => partIn(whole.rest[name]);
  const [database, jobs, log, numbers] = [part("database"), part("jobs"), part("log"), part("numbers")];
  return {
    ...{ status: whole.part.status, release: whole.rest["release"] },
    ...(database && { database: { ...database.part, ...only(database.rest, ["engine", "code"], isText) } }),
    ...(jobs && {
      jobs: {
        ...{ ...jobs.part, ...only(jobs.rest, ["oldestSeconds", "failed"], isCount) },
        ...(Array.isArray(jobs.rest["schedules"]) && { schedules: schedulesIn(jobs.rest["schedules"]) }),
      },
    }),
    ...(log && { log: { ...log.part, ...only(log.rest, ["dropped"], isCount) } }),
    ...(numbers && { numbers: { ...numbers.part, ...only(numbers.rest, ["sending"], isFlag) } }),
  };
}

/** A whole sentence, which is longer than a name may be. It stays on its line and hides nothing. */
const sentence = (text: string) =>
  text.replace(/[^ -~]/gu, (sign) => `\\u{${(sign.codePointAt(0) ?? 0).toString(16)}}`);

const sinceIn = ({ status, since }: Part, isAsked: boolean): string => {
  if (status === "unknown" || !isAsked) {
    return "";
  }
  return since === undefined ? ", since before the start" : `, since ${safeText(since)}`;
};
const line = (name: string, part: Part, isAsked: boolean, more: readonly string[]): string[] => [
  `  ${name}: ${[part.status + sinceIn(part, isAsked), ...more].join(", ")}`,
  ...(part.fix === undefined ? [] : [`    Fix: ${sentence(part.fix)}`]),
];
const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function jobsInWords(
  { oldestSeconds, failed, schedules = [], ...part }: NonNullable<Shown["jobs"]>,
  isAsked: boolean,
): string[] {
  const more = [
    ...(oldestSeconds === undefined ? [] : [`the oldest is due for ${counted(oldestSeconds, "second", "seconds")}`]),
    ...(failed === undefined ? [] : [`${failed} failed in the last 24 hours`]),
  ];
  return [
    ...line("jobs", part, isAsked, more),
    ...schedules.map(
      ({ name, code, since, workspaces }) =>
        `    ${safeText(name)} fails since ${safeText(since)} in ${counted(workspaces, "workspace", "workspaces")}: ${safeText(code)}`,
    ),
  ];
}

function headOf({ status, socket, release = "" }: Pick<Shown, "status" | "socket" | "release">, couldAsk: boolean) {
  if (socket !== undefined) {
    return `Release ${safeText(release)}, ${socket}: ${status}`;
  }
  return `${couldAsk ? "No app runs here" : "Looked at from here"}: ${status}`;
}

/** Every text in it can come from a process of somebody else. Without a process, nobody knows since when. */
export function stateInWords(shown: Shown, couldAsk = true): string[] {
  const { status, socket, release, database, jobs, log, numbers } = shown;
  if (socket !== undefined && release === undefined) {
    return [`${socket}: ${status}`, "  This process does not answer. It hangs, or it is no app."];
  }
  const isAsked = socket !== undefined;
  const parts = [
    ...(database
      ? line("database", database, isAsked, database.code === undefined ? [] : [safeText(database.code)])
      : []),
    ...(jobs ? jobsInWords(jobs, isAsked) : []),
    ...(log
      ? line("log", log, isAsked, log.dropped ? [`${counted(log.dropped, "entry is", "entries are")} lost`] : [])
      : []),
    ...(numbers ? line("numbers", numbers, isAsked, numbers.sending === false ? ["off"] : []) : []),
  ];
  return [headOf(shown, couldAsk), ...parts];
}
