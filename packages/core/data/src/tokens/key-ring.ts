// The keys for the seals of tokens and sign-ins, as a running server knows them. Whoever runs the app can add one at any
// time, and end the others, so each server reads them again and again.
import type { Session, TokenKeyRow } from "@unpublished/database";
import { DataError } from "../error.ts";
import { keyBytes } from "./secret.ts";

export interface TokenKeys {
  /** Those that count, the newest first. */
  readonly counting: readonly Uint8Array[];
  /** For the cookie of a sign-in, which always gets a seal: it only decides about the place in the line. */
  readonly forSignIn: Uint8Array;
  /** The last reading is so old that there may be a key that this server does not know. */
  readonly isOld: boolean;
  /** Reads them if the last reading is too old, and waits for that. It never rejects: `isOld` says whether it worked. */
  ready(): Promise<void>;
  /** For a new token, in the transaction that saves it. So none is made with a key that has ended. */
  forNewToken(session: Pick<Session, "tokenKeys">): Promise<Uint8Array>;
}

/** Every server has read a new key after this time, and stops to trust what it read before it. */
const oldAfterMs = 60_000;
const waitMs = 2000;
const againMs = 1000;

interface Key {
  readonly bytes: Uint8Array;
  readonly canSeal: boolean;
}
interface Reading {
  readonly keys: readonly [Key, ...Key[]];
  readonly counter: number;
  readonly clock: number;
}

/** Asks the database for all that count. `isFirst`: the app is only starting. */
export type ReadKeys = (isFirst: boolean) => Promise<readonly TokenKeyRow[]>;

export class TokenKeyRing implements TokenKeys {
  readonly #ask: ReadKeys;
  readonly #onDamaged: (id: string) => void;
  /** Their IDs were told. */
  readonly #damaged = new Set<string>();
  #last: Reading | undefined;
  #reading: Promise<void> | undefined;
  #failedAt = Number.NEGATIVE_INFINITY;

  /** `onDamaged` gets the ID of a key once, and never its value. */
  constructor(ask: ReadKeys, onDamaged: (id: string) => void) {
    this.#ask = ask;
    this.#onDamaged = onDamaged;
  }

  /** Before the first request. Without a key that is whole a server must not go on: it would refuse every token. */
  async start(): Promise<void> {
    await this.#read(true);
  }

  /** With each sign of life. */
  renew(): Promise<void> {
    this.#reading ??= this.#read(false).finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  }

  async ready(): Promise<void> {
    if (!this.isOld || performance.now() - this.#failedAt < againMs) {
      return;
    }
    const late = Promise.withResolvers<void>();
    const limit = setTimeout(late.resolve, waitMs);
    const failed = () => {
      this.#failedAt = performance.now();
    };
    await Promise.race([this.renew().catch(failed), late.promise]);
    clearTimeout(limit);
  }

  get counting(): readonly Uint8Array[] {
    return this.#known.map(({ bytes }) => bytes);
  }

  get forSignIn(): Uint8Array {
    const keys = this.#known;
    return (keys.find(({ canSeal }) => canSeal) ?? keys[0]).bytes;
  }

  get isOld(): boolean {
    if (this.#last === undefined) {
      return true;
    }
    // The counter alone stands still while the computer sleeps.
    const { counter, clock } = this.#last;
    return Math.max(performance.now() - counter, Date.now() - clock) >= oldAfterMs;
  }

  async forNewToken(session: Pick<Session, "tokenKeys">): Promise<Uint8Array> {
    const found = this.#whole(await session.tokenKeys()).find(({ canSeal }) => canSeal);
    if (found === undefined) {
      throw new DataError("system.busy", "The key for tokens was just replaced. Try again in a minute.");
    }
    return found.bytes;
  }

  get #known(): Reading["keys"] {
    if (this.#last === undefined) {
      throw new TypeError("The keys for tokens were not read yet.");
    }
    return this.#last.keys;
  }

  async #read(isFirst: boolean): Promise<void> {
    const [counter, clock] = [performance.now(), Date.now()];
    this.#last = { keys: this.#whole(await this.#ask(isFirst)), counter, clock };
  }

  /** One that is damaged takes nothing away from the others. */
  #whole(rows: readonly TokenKeyRow[]): Reading["keys"] {
    if (rows.length === 0) {
      throw new Error("This database has no key for tokens yet. Run `migrate expand`, then start the app again.");
    }
    const [newest, ...others] = rows.flatMap(({ id, key, canSeal }): Key[] => {
      const bytes = bytesOf(key);
      if (bytes === undefined && !this.#damaged.has(id)) {
        this.#damaged.add(id);
        this.#onDamaged(id);
      }
      return bytes === undefined ? [] : [{ bytes, canSeal }];
    });
    if (newest === undefined) {
      throw new Error("The key for tokens in the table sys_token_key is damaged. Put it back from a backup.");
    }
    return [newest, ...others];
  }
}

/** No error shows any part of it. */
function bytesOf(text: string): Uint8Array | undefined {
  const key = Buffer.from(text, "base64url");
  return key.length === keyBytes && key.toString("base64url") === text ? key : undefined;
}
