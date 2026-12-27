// How code asks whether whoever called it has a right, and what happens if it forgets to wait for the answer.
import { RefusedByCode } from "./refuse.ts";
import { safeText } from "./safe-text.ts";

/**
 * Whether whoever asks has a right, with the same rights that `data` has in this place.
 *
 * `await can("line.read", "price")`: may they read this field on every record that they may read? `await can("invoice.send")`:
 * do they have this right without a condition? If it depends on the record, the answer is no. It says nothing about single
 * fields of a change.
 *
 * It needs `await`: a promise is always true, so if nobody waits for the answer, the code fails. It takes no check away: what
 * it allowed is asked again when it happens. If nobody is signed in, the answer is no. A name that does not exist throws a
 * `TypeError`, and so does code that has the rights of a role alone.
 */
export type Can = (right: string, field?: string) => Promise<boolean>;

/** The `can` of one piece of code. Services that it uses share it. */
export interface CanOfCode {
  readonly can: Can;
  /** The first call so far for whose answer nobody has waited. */
  forgotten(): TypeError | undefined;
  /** For when the code has ended. From then on, `can` throws. */
  end(): TypeError | undefined;
}

/** `ask` is called only when somebody waits for the answer. */
export function canOfCode(ask: Can): CanOfCode {
  const open = new Set<TypeError>();
  let hasEnded = false;
  const forgotten = () => open.values().next().value;
  const can = (...given: Parameters<Can>): Promise<boolean> => {
    const called = `can(${given.map((one) => (typeof one === "string" ? `"${safeText(one)}"` : String(one))).join(", ")})`;
    if (hasEnded) {
      throw new TypeError(
        `${called} was called after the code had ended, such as in the body of a stream. Ask before, and keep the answer.`,
      );
    }
    const call = new TypeError(
      `Nobody waited for the answer of ${called}. Write await before it: a promise is always true.`,
    );
    open.add(call);
    let answer: Promise<boolean> | undefined;
    const answered = (): Promise<boolean> => {
      answer ??= ask(...given).catch((error: unknown) => {
        throw error instanceof TypeError ? withPlaceOf(call, error) : error;
      });
      return answer;
    };
    return noticing(answered, () => open.delete(call));
  };
  return {
    can: can as Can,
    forgotten,
    end() {
      hasEnded = true;
      return forgotten();
    },
  };
}

/**
 * Stands for the promise that `begin` gives, and says when somebody waits for it. It is no promise of Node.js: `await` would not
 * call its `then`. What `catch` and `finally` give is one of these too, because nobody waits for the answer by calling them.
 */
const noticing = <Value>(begin: () => Promise<Value>, waited: () => void): Promise<Value> =>
  ({
    // biome-ignore lint/suspicious/noThenProperty: whoever waits calls it, and that is how we know.
    then(...next: Parameters<Promise<Value>["then"]>) {
      waited();
      return begin().then(...next);
    },
    catch: (...next: Parameters<Promise<Value>["catch"]>) => noticing(() => begin().catch(...next), waited),
    finally: (...next: Parameters<Promise<Value>["finally"]>) => noticing(() => begin().finally(...next), waited),
    [Symbol.toStringTag]: "Promise",
  }) as Promise<Value>;

/** The line in the code of the app, in place of one in the framework. */
function withPlaceOf(call: TypeError, { message }: TypeError): TypeError {
  const placed = new TypeError(message);
  const frames = call.stack?.slice(call.stack.indexOf("\n    at ")) ?? "";
  placed.stack = `TypeError: ${message}${frames}`;
  return placed;
}

/**
 * Runs a piece of code that has this `can`. If it forgot a call, it has failed, whatever it gave, and also if it refused with
 * a sentence of its own: that was decided without the answer. Any other error counts first, because it can come before the
 * code gets to its `await`.
 */
export async function untilCanEnds<Value>({ end }: CanOfCode, code: () => Value | Promise<Value>): Promise<Value> {
  let ended: { readonly value: Value } | { readonly refusal: RefusedByCode };
  try {
    ended = { value: await code() };
  } catch (error) {
    if (!(error instanceof RefusedByCode)) {
      end();
      throw error;
    }
    ended = { refusal: error };
  }
  const call = end();
  if (call !== undefined) {
    throw call;
  }
  if ("refusal" in ended) {
    throw ended.refusal;
  }
  return ended.value;
}
