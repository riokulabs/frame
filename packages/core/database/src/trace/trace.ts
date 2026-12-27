// The parts of a request, a job or a command, each with its time and the one that it stands in (RFC 72 rules 23 to 27, 31 and
// 32). What a part is called comes from the code of the app or from the framework, so nothing here can hold what somebody typed.
import { AsyncLocalStorage } from "node:async_hooks";
import type { EndedPart, PartKind, PartValues } from "@unpublished/contracts";

export { aboutQuery } from "./about.ts";

export interface NewPart {
  readonly kind: PartKind;
  readonly name: string;
  readonly values?: PartValues;
}
/** What is known only when it has ended. `failed` is a code. */
export interface PartEnd {
  readonly failed?: string | undefined;
  readonly values?: PartValues;
}
type EndPart = (end?: PartEnd) => void;

/** The first ones say what happened. A loop with thousands of questions would only fill the memory. */
const mostParts = 200;

interface OpenPart extends NewPart {
  readonly parent: number | undefined;
  readonly began: number;
  ended?: number;
  end?: PartEnd;
}

export class Trace {
  readonly #parts: OpenPart[] = [];
  readonly #beganAt = Date.now();
  readonly #began = performance.now();
  #leftOut = 0;
  #endedAt: number | undefined;

  constructor(first: NewPart) {
    this.#parts.push({ ...first, parent: undefined, began: this.#began });
  }

  /** Its place, or that of the one around it if there is no room for more. */
  begin(part: NewPart, parent: number): { readonly place: number; readonly end: EndPart } {
    if (this.#endedAt !== undefined || this.#parts.length >= mostParts) {
      this.#leftOut += this.#endedAt === undefined ? 1 : 0;
      return { place: parent, end() {} };
    }
    const own: OpenPart = { ...part, parent, began: performance.now() };
    const place = this.#parts.push(own) - 1;
    return {
      place,
      end: (end = {}) => {
        if (this.#endedAt === undefined && own.ended === undefined) {
          own.ended = performance.now();
          own.end = end;
        }
      },
    };
  }

  /** How many parts there was no room for. */
  get leftOut(): number {
    return this.#leftOut;
  }

  /** What still runs ends here, and nothing that comes later is in it. A second call changes nothing. */
  stop(): void {
    this.#endedAt ??= performance.now();
  }

  /** `last` is about the whole, whose name may be known only now. */
  end({ name: lastName, ...last }: PartEnd & { readonly name?: string } = {}): readonly EndedPart[] {
    this.stop();
    const { [0]: whole } = this.#parts;
    return this.#parts.map((part): EndedPart => {
      const { kind, name, values, parent, began, ended = this.#endedAt ?? began, end = {} } = part;
      const { failed, values: later } = part === whole ? last : end;
      return {
        ...{ kind, startedAt: this.#beganAt + (began - this.#began), ms: ended - began },
        name: part === whole && lastName !== undefined ? lastName : name,
        ...(parent !== undefined && { parent }),
        ...(failed !== undefined && { failed }),
        values: { ...values, ...later },
      };
    });
  }
}

/** Where the code that runs now stands. `statement`: what the next statement is about. */
interface Standing {
  readonly trace: Trace;
  readonly part: number;
  readonly statement?: NewPart;
}
const standing = new AsyncLocalStorage<Standing>();

/** All that `run` begins belongs to this trace. */
export const inTrace = <T>(trace: Trace | undefined, run: () => T): T =>
  trace === undefined ? run() : standing.run({ trace, part: 0 }, run);

export const isTraced = (): boolean => standing.getStore() !== undefined;

/** Begins a part that no other one stands in. Call what it gives when it is over; a second call does nothing. */
export function beginPart(part: NewPart): EndPart | undefined {
  const own = standing.getStore();
  return own?.trace.begin(part, own.part).end;
}

/** What `inside` runs stands in this part, until `end` is called. Nothing if nobody wants a trace. */
export function enterPart(part: NewPart): { inside<T>(run: () => T): T; readonly end: EndPart } | undefined {
  const own = standing.getStore();
  if (own === undefined) {
    return undefined;
  }
  const { place, end } = own.trace.begin(part, own.part);
  return { inside: (run) => standing.run({ trace: own.trace, part: place }, run), end };
}

/** The same for one function. `endOf` says how it ended. It throws what `run` throws. */
export async function partOf<T>(
  part: NewPart,
  run: () => Promise<T>,
  endOf: (value: T) => PartEnd,
  failedWith: (error: unknown) => string | undefined,
): Promise<T> {
  const entered = enterPart(part);
  if (entered === undefined) {
    return run();
  }
  try {
    const value = await entered.inside(run);
    entered.end(endOf(value));
    return value;
  } catch (error) {
    entered.end({ failed: failedWith(error) });
    throw error;
  }
}

const ofFramework = (operation: string): NewPart => ({
  kind: "statement",
  name: `${operation} framework`,
  values: { "db.collection.name": "framework", "db.operation.name": operation },
});

/** The statements that `run` sends are about this. */
export function aboutStatement<T>(statement: NewPart | undefined, run: () => T): T {
  const own = standing.getStore();
  return own === undefined
    ? run()
    : standing.run({ trace: own.trace, part: own.part, ...(statement && { statement }) }, run);
}
/** One that the framework needs for itself, unless `aboutStatement` has said another. */
export function beginStatement(engine: string, text: string): EndPart | undefined {
  const own = standing.getStore();
  if (own === undefined) {
    return undefined;
  }
  const { values, ...about } = own.statement ?? ofFramework(/^\s*select/iu.test(text) ? "read" : "write");
  return beginPart({ ...about, values: { "db.system.name": systems[engine] ?? engine, ...values } });
}
/** As the standard of OpenTelemetry has them. */
const systems: Readonly<Record<string, string>> = { postgres: "postgresql", mariadb: "mariadb" };
