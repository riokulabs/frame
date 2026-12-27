// What a process that runs the app has to do with the first process, which started it.
import cluster from "node:cluster";

/** Which of them it is. */
const variable = "APP_PROCESS";

export type StopSignal = "SIGTERM" | "SIGINT";
/** `starting`: it hears a stop from now on. `waiting`: for its database. `running`: it answers requests. */
export type ProcessState = "starting" | "waiting" | "running";
/** To the first process, at each change and every few seconds: whoever says nothing hangs. */
interface FromOther {
  readonly state: ProcessState;
}
const tellEach = 5_000;

interface FromFirst {
  readonly stop: StopSignal;
}

/** For the first process. */
export const variableFor = (number: number) => ({ [variable]: String(number) });
export const isState = (message: unknown): message is FromOther => has(message, "state");
const isStop = (message: unknown): message is FromFirst => has(message, "stop");
const has = (message: unknown, name: string) => typeof message === "object" && message !== null && name in message;

/** What a process that runs the app knows of the start that it belongs to. */
export interface ProcessRole {
  /** From 1 on. Absent if this is the only process. */
  readonly number?: number;
  tell(state: ProcessState): void;
  /** `stop` is called for each signal to stop. If a first process passes them on, also once if that one has died. */
  onStop(stop: () => void): void;
}

/** One process that does everything itself. */
export const onlyProcess: ProcessRole = {
  tell: () => {},
  onStop(stop) {
    process.on("SIGTERM", stop).on("SIGINT", stop);
  },
};

/** Nothing in a process that no first process of ours has started. Call it once. */
export function otherProcess(): ProcessRole | undefined {
  const { worker } = cluster;
  const number = Number(process.env[variable]);
  delete process.env[variable]; // It is about this process, and not about one that the app starts.
  if (worker === undefined || !Number.isInteger(number) || number < 1) {
    return undefined;
  }
  worker.exitedAfterDisconnect = true; // Otherwise Node.js ends this process in the middle of its answers if the first one dies.
  let last: ProcessState = "starting";
  const tell = (state: ProcessState) => {
    last = state;
    process.send?.({ state } satisfies FromOther, () => {}); // The first process may have died.
  };
  return {
    number,
    tell,
    onStop(stop) {
      let isStopping = false;
      process.on("message", (message) => {
        if (isStop(message)) {
          isStopping = true;
          stop();
        }
      });
      process.on("disconnect", () => {
        if (!isStopping) {
          stop();
        }
      });
      // After Ctrl+C the system sends the signal to every process. The first one passes it on, so here it would count twice.
      process.on("SIGTERM", () => {}).on("SIGINT", () => {});
      setInterval(() => tell(last), tellEach).unref();
      tell("starting"); // Node.js drops a message that comes before somebody listens, and says nothing.
    },
  };
}
