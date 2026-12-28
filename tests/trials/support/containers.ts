// Containers of a trial, on a network of their own. Each has the name of its trial in front, and nothing else is ever touched.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

export interface Ended {
  readonly code: number | null;
  readonly output: string;
  readonly errors: string;
}
export interface Container {
  readonly name: string;
  readonly address: string;
  /** One line for its input. */
  write(line: string): void;
  readonly ended: Promise<Ended>;
}
export interface ContainerWanted {
  readonly name: string;
  readonly image: string;
  readonly command: readonly string[];
  readonly processors: number;
  /** Only on these processors of the computer, such as `0-7,16-23`. Both images have the entry point and `taskset`. */
  readonly boundTo?: string;
  readonly memory: string;
  readonly environment?: Readonly<Record<string, string>>;
  readonly volumes?: readonly string[];
  readonly folder?: string;
  readonly onLine?: (line: string) => void;
  /** Stays with its files when it has ended, so that it can be started again. */
  readonly isKept?: true;
}

/** Longer than any trial. Podman ends the containers then, if this program could not. */
const longestLife = 3 * 3600;
const mostKept = 200_000;

/** Runs Podman and waits for its end. */
export function podman(args: readonly string[], input = ""): Promise<Ended> {
  return new Promise((resolve, reject) => {
    const child = spawn("podman", args, { stdio: ["pipe", "pipe", "pipe"] });
    const parts: { output: string[]; errors: string[] } = { output: [], errors: [] };
    child.stdout.setEncoding("utf8").on("data", (text: string) => parts.output.push(text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => parts.errors.push(text));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output: parts.output.join(""), errors: parts.errors.join("") }));
    child.stdin.on("error", () => {}).end(input);
  });
}

async function succeed(args: readonly string[]): Promise<string> {
  const { code, output, errors } = await podman(args);
  if (code !== 0) {
    throw new Error(`podman ${args.slice(0, 2).join(" ")} failed: ${errors.trim()}`);
  }
  return output.trim();
}

/** 02 in front: given by a program and not by the maker of a card. */
const newHardwareAddress = () => `02:${randomBytes(5).toString("hex").match(/../gu)?.join(":")}`;

/** The network of one trial, and all containers on it. `close` removes them. */
export class TrialContainers {
  readonly #trial: string;
  readonly #all = new Set<string>();
  #subnet = "";
  /** The first address belongs to the computer. */
  #next = 10;

  constructor(trial: string) {
    this.#trial = trial;
  }

  async open(): Promise<void> {
    await succeed(["network", "create", this.#trial]);
    const format = "{{range .Subnets}}{{.Subnet}} {{end}}";
    this.#subnet = await succeed(["network", "inspect", "--format", format, this.#trial]);
  }

  /** No address is used twice, so the database can tell a server from the one that had its name before. */
  nextAddress(): string {
    const [first] = this.#subnet.split(".0/");
    this.#next += 1;
    return `${first}.${this.#next}`;
  }

  start(wanted: ContainerWanted, address = this.nextAddress()): Container {
    const name = `${this.#trial}-${wanted.name}`;
    const { image, command, processors, boundTo, memory, environment = {}, volumes = [], folder } = wanted;
    const bound = boundTo === undefined ? [] : ["-c", boundTo, "docker-entrypoint.sh"];
    const options = [
      ...["run", ...(wanted.isKept ? [] : ["--rm"]), "--interactive", "--name", name, "--pull", "missing"],
      ...["--timeout", String(longestLife), "--network", this.#trial, "--ip", address],
      ...["--cpus", String(processors), "--memory", memory, "--memory-swap", memory, "--pids-limit", "512"],
      ...["--http-proxy=false", "--security-opt", "no-new-privileges"],
      ...volumes.flatMap((volume) => ["--volume", volume]),
      ...(folder === undefined ? [] : ["--workdir", folder]),
      // With another one after the restart, the others would go on sending to the old one for up to half a minute.
      ...(wanted.isKept ? ["--mac-address", newHardwareAddress()] : []),
      ...(boundTo === undefined ? [] : ["--entrypoint", "taskset"]),
      // Without a value, Podman takes it from its own environment. So no secret stands in the list of processes.
      ...Object.keys(environment).flatMap((key) => ["--env", key]),
    ];
    this.#all.add(name);
    const child = spawn("podman", [...options, image, ...bound, ...command], {
      env: { ...process.env, ...environment },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {});
    const kept = { output: "", errors: "" };
    let rest = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      kept.output = (kept.output + text).slice(-mostKept);
      const lines = (rest + text).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        wanted.onLine?.(line);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      kept.errors = (kept.errors + text).slice(-mostKept);
    });
    const ended = new Promise<Ended>((resolve, reject) => {
      child.on("error", reject).on("close", (code) => resolve({ code, ...kept }));
    });
    ended.catch(() => {});
    return { name, address, ended, write: (line) => child.stdin.write(`${line}\n`) };
  }

  /** Without a warning, as when a computer loses its power. */
  async kill({ name, ended }: Container): Promise<void> {
    await succeed(["kill", "--signal", "KILL", name]);
    await ended;
  }

  /** One that is kept, with the address and the files that it had. */
  async startAgain({ name }: Container): Promise<void> {
    await succeed(["start", name]);
  }

  /** One that is kept. Gives the end only when nothing of it runs any more. */
  async endKept({ name }: Container, how: "kill" | "stop"): Promise<void> {
    await succeed(how === "kill" ? ["kill", "--signal", "KILL", name] : ["stop", "--time", "60", name]);
    await succeed(["wait", name]);
  }

  /** How long its processors have worked since it began, in seconds. */
  async secondsOfWork({ name }: Container): Promise<number> {
    const stat = await succeed(["exec", name, "cat", "/sys/fs/cgroup/cpu.stat"]);
    return Number(/^usage_usec (\d+)$/mu.exec(stat)?.[1]) / 1_000_000;
  }

  /** As an operator stops it. */
  async stop({ name, ended }: Container): Promise<void> {
    await succeed(["stop", "--time", "60", name]);
    await ended;
  }

  async close(): Promise<void> {
    if (this.#all.size > 0) {
      await podman(["rm", "--force", "--ignore", "--volumes", "--time", "0", ...this.#all]);
    }
    await podman(["network", "rm", "--force", this.#trial]);
  }
}
