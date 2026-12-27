// The servers of a trial, in production, each in a container of its own. What they write is read here: the jobs that begin, and each
// entry of the log with the code of an error.
import { join } from "node:path";
import { command, nodeImage, repository } from "./app.ts";
import type { Container, Ended, TrialContainers } from "./containers.ts";
import type { ListFile } from "./list-file.ts";
import type { ServerEntry } from "./lists.ts";

/** Each server says at its start that every member can call two routes of the example, which is meant so. */
const saidAtStart = "route.for_all_members";

export const serverPort = 3000;
/** The address under which people would know the app. */
export const publicHost = "trial.example.com";

export interface ServersOptions {
  readonly containers: TrialContainers;
  readonly app: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly list: ListFile<ServerEntry>;
  /** Files that stand in the place of others, for a planted fault. */
  readonly volumes?: readonly string[];
  readonly onJob: (server: string, at: number) => void;
}

export class TrialServers {
  readonly #options: ServersOptions;
  readonly #running = new Map<string, Container>();
  /** What each server wrote, one after the other. */
  readonly #output: string[] = [];
  #starts = 0;

  constructor(options: ServersOptions) {
    this.#options = options;
  }

  /** `tell` hears the address before the server runs, so nobody meets one that they do not know. */
  start(server: string, tell: (address: string) => void): void {
    const { containers, app, environment, volumes = [] } = this.#options;
    this.#starts += 1;
    const address = containers.nextAddress();
    tell(address);
    const container = containers.start(
      {
        ...{ name: `server-${server}-${this.#starts}`, image: nodeImage, processors: 1, memory: "512m", folder: app },
        command: ["node", command, "start"],
        environment: {
          ...environment,
          ...{ APP__CORE__ENVIRONMENT: "production", APP__CORE__HOST: "0.0.0.0" },
          ...{ APP__CORE__PORT: String(serverPort), APP__CORE__PUBLIC_URL: `https://${publicHost}` },
        },
        volumes: [`${repository}:${repository}:ro`, ...volumes],
        onLine: (line) => this.#read(server, line),
      },
      address,
    );
    this.#running.set(server, container);
    container.ended.then(
      (ended) => this.#over(server, container, ended),
      (error) => this.#output.push(`server ${server}: ${error}`),
    );
  }

  #read(server: string, line: string): void {
    this.#output.push(`${server} ${line}`);
    if (!line.startsWith("{")) {
      return;
    }
    const { trial, at, job, project, error } = JSON.parse(line);
    if (trial === "job started") {
      this.#options.list.add({ event: "job started", at, server, job, project });
      this.#options.onJob(server, at);
    } else if (typeof error?.code === "string" && error.code !== saidAtStart) {
      this.#options.list.add({ event: "error", at: Date.now(), server, code: error.code });
    }
  }

  /** A server that ends although nobody has ended it. */
  #over(server: string, container: Container, { code, errors }: Ended): void {
    if (errors !== "") {
      this.#output.push(`${server} ${errors}`);
    }
    if (this.#running.get(server) === container) {
      this.#options.list.add({ event: "error", at: Date.now(), server, code: `it ended by itself with ${code}` });
    }
  }

  /** Gives the address that it had. */
  async kill(server: string): Promise<string> {
    const container = this.#take(server);
    this.#options.list.add({ event: "killed", at: Date.now(), server });
    await this.#options.containers.kill(container);
    return container.address;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#running.keys()].map((server) => this.#options.containers.stop(this.#take(server))));
  }

  #take(server: string): Container {
    const container = this.#running.get(server);
    if (container === undefined) {
      throw new Error(`The server ${server} does not run.`);
    }
    this.#running.delete(server);
    return container;
  }

  get output(): string {
    return `${this.#output.join("\n")}\n`;
  }
}

export const folderOfTrials = join(repository, "dist/trials");
