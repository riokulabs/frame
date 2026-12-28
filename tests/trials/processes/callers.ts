// Runs in a container beside the app: so many people who each send the next request as soon as they have the answer to the last
// one. One process of Node.js is too slow to ask eight others, so the people are spread over several.
import cluster from "node:cluster";
import { once } from "node:events";
import { Agent, request } from "node:http";
import { createInterface } from "node:readline";

export const kinds = ["route", "list", "change", "booking"] as const;
export type Kind = (typeof kinds)[number];
export interface Order {
  readonly address: string;
  /** Without it, each person gets a tent of their own, and says nothing about it. */
  readonly kind?: Kind;
  readonly seconds: number;
}
export interface Heard {
  /** Those with a 2xx, in one second. */
  readonly answers: number;
  /** The same, in all of the time. */
  readonly count: number;
  /** By status and code. */
  readonly refused: Readonly<Record<string, number>>;
  /** In milliseconds. */
  readonly half: number;
  readonly most95: number;
}
interface Part {
  readonly times: readonly number[];
  readonly refused: Readonly<Record<string, number>>;
}

export const names = { token: "TRIAL_TOKEN", host: "TRIAL_HOST", port: "TRIAL_PORT", people: "TRIAL_PEOPLE" };
const callers = 8;
const { [names.token]: token = "", [names.host]: host = "", [names.port]: port = "" } = process.env;

interface Person {
  tent: string;
  version: number;
  bookings: number;
}
interface Answer {
  readonly status: number;
  readonly json: { readonly id?: string; readonly version?: number; readonly code?: string };
}

/** Nobody else books this tent, so no answer says that it is taken. */
const bookingFor = (person: Person) => {
  const start = Date.UTC(2030, 0, 1, person.bookings * 4);
  person.bookings += 1;
  const at = (time: number) => new Date(time).toISOString();
  return { tent: person.tent, period: { start: at(start), end: at(start + 3_600_000) } };
};

class Callers {
  readonly #agent = new Agent({ keepAlive: true });
  readonly #people: Person[];

  constructor(count: number) {
    this.#people = Array.from({ length: count }, () => ({ tent: "", version: 0, bookings: 0 }));
  }

  async obey({ address, kind, seconds }: Order): Promise<Part> {
    const times: number[] = [];
    const refused: Record<string, number> = {};
    await Promise.all(
      this.#people.map(async (person) => {
        if (kind === undefined) {
          const { status, json } = await this.#ask(address, "POST", "/api/v1/tents", { name: "Trial" });
          if (json.id === undefined || json.version === undefined) {
            throw new Error(`A tent could not be made: ${status} ${JSON.stringify(json)}`);
          }
          Object.assign(person, { tent: json.id, version: json.version });
          return;
        }
        for (const end = performance.now() + seconds * 1000; performance.now() < end; ) {
          const begun = performance.now();
          const { status, json } = await this.#send(address, kind, person);
          if (status >= 200 && status < 300) {
            times.push(performance.now() - begun);
          } else {
            const what = `${status} ${json.code ?? ""}`;
            refused[what] = (refused[what] ?? 0) + 1;
          }
        }
      }),
    );
    return { times, refused };
  }

  async #send(address: string, kind: Kind, person: Person): Promise<Answer> {
    if (kind === "route") {
      return this.#ask(address, "GET", "/hello");
    }
    if (kind === "list") {
      return this.#ask(address, "GET", "/api/v1/tents?limit=20");
    }
    if (kind === "booking") {
      return this.#ask(address, "POST", "/api/v1/bookings", bookingFor(person));
    }
    const name = `Trial ${person.version}`;
    const answer = await this.#ask(address, "PATCH", `/api/v1/tents/${person.tent}`, { name }, person.version);
    person.version = answer.json.version ?? person.version;
    return answer;
  }

  #ask(address: string, method: string, path: string, body?: object, version?: number): Promise<Answer> {
    const text = body === undefined ? "" : JSON.stringify(body);
    return new Promise((resolve) => {
      const failed = (error: Error) => resolve({ status: 0, json: { code: error.message } });
      const headers = {
        ...{ Host: host, Authorization: `Bearer ${token}` },
        ...(text !== "" && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }),
        ...(version !== undefined && { "If-Match": `"${version}"` }),
      };
      const asking = request({ host: address, port, path, method, agent: this.#agent, headers }, (answer) => {
        const pieces: Buffer[] = [];
        answer
          .on("data", (piece: Buffer) => pieces.push(piece))
          .on("end", () => {
            const read = Buffer.concat(pieces).toString();
            resolve({ status: answer.statusCode ?? 0, json: read.startsWith("{") ? JSON.parse(read) : {} });
          })
          .on("error", failed);
      });
      asking.on("error", failed).end(text);
    });
  }
}

const together = (parts: readonly Part[], seconds: number): Heard => {
  const times = parts.flatMap((part) => part.times).sort((a, b) => a - b);
  const refused: Record<string, number> = {};
  for (const [what, count] of parts.flatMap((part) => Object.entries(part.refused))) {
    refused[what] = (refused[what] ?? 0) + count;
  }
  const at = (share: number) => times[Math.floor(times.length * share)] ?? 0;
  return { answers: times.length / seconds, count: times.length, refused, half: at(0.5), most95: at(0.95) };
};

/** Each order is a line of the input, and each answer a line of the output. */
async function lead(): Promise<void> {
  const workers = Array.from({ length: callers }, () => cluster.fork());
  await Promise.all(workers.map((worker) => once(worker, "online")));
  for await (const line of createInterface({ input: process.stdin })) {
    const order: Order = JSON.parse(line);
    const parts = await Promise.all(
      workers.map(async (worker) => {
        const heard = once(worker, "message");
        worker.send(order);
        const [part] = await heard;
        return part as Part;
      }),
    );
    process.stdout.write(`${JSON.stringify(together(parts, order.seconds))}\n`);
  }
  cluster.disconnect();
}

if (import.meta.main && cluster.isPrimary) {
  cluster.on("exit", (_, code) => {
    if (code !== 0) {
      process.exit(1); // It has said why. Without it, the numbers would be wrong.
    }
  });
  await lead();
} else if (cluster.isWorker) {
  const all = new Callers(Number(process.env[names.people]) / callers);
  process.on("message", async (order: Order) => process.send?.(await all.obey(order)));
}
