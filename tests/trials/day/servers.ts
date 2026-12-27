// What each fault left behind: a server that did not come back, connections in the database, and errors in the logs.
import type { ServerEntry } from "../support/lists.ts";
import type { Fault } from "./faults.ts";
import type { Rows } from "./rows.ts";

/** From the kill of a server until it is ready again. */
const longestStart = 60_000;
/** After that, another server has begun the job of one that a fault hit, if one is free. */
const longestPause = 120_000;

export function compareServers(rows: Rows, servers: readonly ServerEntry[], faults: readonly Fault[]): void {
  compareEnds(rows, faults);
  compareLeft(rows, servers, faults);
  compareErrors(rows, servers, faults);
}

/** A fault without an end would explain every failure from there on. */
function compareEnds(rows: Rows, faults: readonly Fault[]): void {
  const row = "every fault is over in time";
  for (const { kind, at, until, servers } of faults) {
    rows.checked(row);
    if (until === Number.POSITIVE_INFINITY || (kind === "killed" && until - at > longestStart)) {
      rows.wrong(row, at, `${kind} at ${at}, server ${servers.join(", ")}: over after ${until - at} ms`);
    }
  }
}

/** A killed server has to be gone from the database too. One that nobody has inspected counts as wrong. */
function compareLeft(rows: Rows, servers: readonly ServerEntry[], faults: readonly Fault[]): void {
  const row = "nothing of a killed server is left";
  const killed = faults.filter(({ kind }) => kind === "killed");
  for (const [index, { at, servers: hit }] of killed.entries()) {
    const [server = ""] = hit;
    const next = killed.slice(index + 1).find((one) => one.servers.includes(server))?.at ?? Number.POSITIVE_INFINITY;
    const found = servers.find(
      (one) => one.event === "inspected" && one.server === server && one.at > at && one.at < next,
    );
    const left = found?.event === "inspected" ? found.connections + found.transactions + found.locks : undefined;
    rows.checked(row);
    if (left !== 0) {
      const what =
        left === undefined ? "nobody has inspected what is left" : `${left} connections, transactions and locks`;
      rows.wrong(row, at, `server ${server}, killed at ${at}: ${what}`);
    }
  }
}

function compareErrors(rows: Rows, servers: readonly ServerEntry[], faults: readonly Fault[]): void {
  const row = "no server has an error in its log that no fault explains";
  for (const entry of servers) {
    rows.checked(row);
    if (entry.event === "error" && !faults.some((fault) => explainsError(fault, entry))) {
      rows.wrong(row, entry.at, `server ${entry.server} at ${entry.at}: ${entry.code}`);
    }
  }
}

/** Any server says that it takes back a job. That it cannot work, only one that the fault hits. */
function explainsError(fault: Fault, { server, at, code }: Extract<ServerEntry, { event: "error" }>): boolean {
  const { kind, answers, tailMs, servers, jobAgainMs } = fault;
  const end = kind === "killed" ? fault.at : fault.until;
  if (code === "job.worker_lost") {
    return jobAgainMs !== undefined && at >= fault.at + jobAgainMs && at <= end + longestPause;
  }
  const isAway = kind !== "killed" && (answers.includes(code) || (answers.length > 0 && code.startsWith("database.")));
  return isAway && servers.includes(server) && at >= fault.at && at <= fault.until + tailMs;
}
