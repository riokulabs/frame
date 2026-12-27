// What the trials that measure have in common.
import { randomBytes } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { cpus } from "node:os";

/** An address without a record. The limit is so high that nobody reaches it. */
export const hello = `import { route } from "@unpublished/sdk";

export const hello = route("GET /hello", { from: "anyone", limit: "100000000 per minute", handle: () => ({ hello: "you" }) });
`;

/** A core has one or two processors. The app gets half of the cores, and the database and the callers a quarter each. */
export function processorsFor() {
  const siblings = globSync("/sys/devices/system/cpu/cpu[0-9]*/topology/thread_siblings_list");
  const cores = [...new Set(siblings.map((file) => readFileSync(file, "utf8").trim()))].sort(
    (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10),
  );
  const [half, quarter] = [Math.floor(cores.length / 2), Math.floor(cores.length / 4)];
  if (quarter === 0) {
    throw new Error("This measurement needs a computer with 4 cores at least, and one with 16 for all rows.");
  }
  const bound = (from: number, to: number) => {
    const boundTo = cores.slice(from, to).join(",");
    return { boundTo, processors: (cpus().length / cores.length) * (to - from), cores: to - from };
  };
  return { app: bound(0, half), database: bound(half, half + quarter), callers: bound(half + quarter, cores.length) };
}
export type Processors = ReturnType<typeof processorsFor>;
export type Place = Omit<Processors["app"], "cores">;
export const placeOf = ({ cores: _, ...place }: Processors["app"]): Place => place;

/** Gives the lines of its output, one for each call. */
export class Lines {
  readonly #lines: string[] = [];
  #hear = Promise.withResolvers<void>();

  readonly add = (line: string) => {
    this.#lines.push(line);
    this.#hear.resolve();
    this.#hear = Promise.withResolvers();
  };
  async next(): Promise<string> {
    while (this.#lines.length === 0) {
      await this.#hear.promise;
    }
    return this.#lines.shift() ?? "";
  }
}

export const secret = () => randomBytes(24).toString("hex");

export const middle = (all: readonly number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
