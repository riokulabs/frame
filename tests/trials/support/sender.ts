// Sends requests as a careful client does, and writes down each attempt and its answer. If it hears nothing, it sends the same
// request again with the same repeat key, until it knows what became of it.
import { request } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import type { Distributor } from "./distributor.ts";
import type { ListFile } from "./list-file.ts";
import type { EndedEntry, SentEntry } from "./lists.ts";

export interface Call {
  readonly method: "GET" | "POST" | "PATCH";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: object;
}
export interface Wanted extends Pick<SentEntry, "kind" | "about" | "expectsRefusal"> {
  /** `key` is the same for each attempt, and `request` its number. */
  readonly call: (request: string, key: string) => Call;
  /** The server for the first attempt. */
  readonly to?: string;
}
export interface SenderOptions {
  readonly distributor: Distributor;
  readonly port: number;
  readonly host: string;
  readonly token: string;
  readonly list: ListFile<SentEntry | EndedEntry>;
  /** A planted fault: each attempt gets a key of its own. */
  readonly forgetsKeys: boolean;
}
type Answer = Pick<EndedEntry, "status" | "code" | "record">;

/** The app has no longer than 30 seconds for an answer. */
const longestAnswerMs = 35_000;
/** At the address of a dead server nobody says no. So whoever shares the requests gives up soon, as a proxy has to. */
const longestConnectMs = 1000;
/** The count asks for a second at least, and a timer can come a little early. */
const pauseMs = 1100;
/** A request that nobody answers for so long has failed, and the count says so. */
const longestRequestMs = 58_000;
const isUnknown = new Set(["request.in_progress", "system.outcome_unknown"]);

export class Sender {
  readonly #options: SenderOptions;
  #requests = 0;
  #open = 0;
  /** From then on a request has its time. Infinity while nothing can be saved. */
  #timeFrom = 0;

  constructor(options: SenderOptions) {
    this.#options = options;
  }

  /** How many wait for their end. */
  get open(): number {
    return this.#open;
  }

  /** Whoever asks waits as long as nothing can be saved, and has the usual time again afterwards. */
  waitWhile(isBroken: boolean): void {
    this.#timeFrom = isBroken ? Number.POSITIVE_INFINITY : Date.now();
  }

  /** Gives the last answer. */
  async send(wanted: Wanted): Promise<EndedEntry & { readonly request: string }> {
    const { distributor, forgetsKeys } = this.#options;
    this.#requests += 1;
    this.#open += 1;
    const id = `r${String(this.#requests).padStart(7, "0")}`;
    const begun = Date.now();
    try {
      for (let attempt = 1; ; attempt += 1) {
        const server = (attempt === 1 ? wanted.to : undefined) ?? (await distributor.choose());
        const ended = await this.#attempt(wanted, { id, attempt, server, key: forgetsKeys ? `${id}-${attempt}` : id });
        if (!isForAgain(ended) || Date.now() > Math.max(begun, this.#timeFrom) + longestRequestMs) {
          return ended;
        }
        await pause(pauseMs);
      }
    } finally {
      this.#open -= 1;
    }
  }

  async #attempt(
    { kind, about, expectsRefusal, call }: Wanted,
    { id, attempt, server, key }: { id: string; attempt: number; server: string; key: string },
  ): Promise<EndedEntry> {
    const { list } = this.#options;
    const what = { request: id, attempt };
    list.add({
      ...{ event: "sent", at: Date.now(), ...what, kind },
      ...(about !== undefined && { about }),
      ...(expectsRefusal && { expectsRefusal }),
    });
    const answer = await this.#ask(server, call(id, key));
    const ended: EndedEntry = { event: "ended", at: Date.now(), ...what, server, ...answer };
    list.add(ended);
    return ended;
  }

  /** Without an answer, or with half of one, it gives nothing. */
  #ask(server: string, { method, path, headers = {}, body }: Call): Promise<Answer> {
    const { distributor, port, host, token } = this.#options;
    const text = body === undefined ? "" : JSON.stringify(body);
    return new Promise((resolve) => {
      const asking = request(
        {
          ...{ host: distributor.addressOf(server), port, path, method, agent: false },
          signal: AbortSignal.timeout(longestAnswerMs),
          headers: {
            ...{ Host: host, Authorization: `Bearer ${token}` },
            ...(text !== "" && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }),
            ...headers,
          },
        },
        (answer) => {
          let read = "";
          answer
            .setEncoding("utf8")
            .on("data", (piece: string) => {
              read += piece;
            })
            .on("end", () => resolve({ status: answer.statusCode ?? 0, ...contentOf(read) }))
            .on("error", () => resolve({}));
        },
      );
      asking.on("error", () => resolve({})).end(text);
      const tooLong = setTimeout(() => asking.destroy(), longestConnectMs);
      asking.on("socket", (socket) => socket.on("connect", () => clearTimeout(tooLong)));
      asking.on("close", () => clearTimeout(tooLong));
    });
  }
}

function contentOf(text: string): Pick<Answer, "code" | "record"> {
  if (!text.startsWith("{")) {
    return {};
  }
  const { id, version, code } = JSON.parse(text);
  return {
    ...(typeof code === "string" && { code }),
    ...(typeof id === "string" && { record: { id, ...(typeof version === "number" && { version }) } }),
  };
}

/** Nobody knows yet what became of it, or the server could not take it. */
const isForAgain = ({ status = 0, code = "" }: EndedEntry): boolean =>
  status === 0 || status >= 500 || status === 429 || isUnknown.has(code);
