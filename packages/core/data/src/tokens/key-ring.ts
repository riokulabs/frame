// The keys for the seals of tokens and sign-ins, as a running server knows them. Whoever runs the app can add one at any
// time, and end the others, so each server reads them again and again.
import type { Session, TokenKeyRow } from "@unpublished/database";
import { RaisedDataError } from "../error.ts";
import { keyBytes } from "./secret.ts";

export interface TokenKeys {
  /** Those that count, the newest first. The same list until they are read again. */
  readonly counting: readonly Uint8Array[];
  /** For the cookie of a sign-in, which always gets a seal: it only decides about the place in the line. */
  readonly forSignIn: Uint8Array;
  /** The last reading is so old that there may be a key that this server does not know. */
  readonly isOld: boolean;
  /** Reads them if the last reading is too old, and waits for that. It never rejects: `isOld` says whether it worked. */
  ready(): Promise<void>;
  /**
   * For a new token, right before the transaction that saves it, if the keys stand in another database. Nothing if they
   * stand beside the tokens: then `forNewToken` reads them in the transaction.
   */
  beforeNewToken(): Promise<Uint8Array | undefined>;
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
  /** None, if the only one that has not ended is damaged. Then every token is refused, and the others do not go on. */
  readonly keys: readonly Key[];
  readonly counting: readonly Uint8Array[];
  /** Which always is there: it decides about nothing but a place in the line. */
  readonly forSignIn: Uint8Array;
  readonly counter: number;
  readonly clock: number;
}

/** Asks the database for all that count. `isFirst`: the app is only starting. */
export type ReadKeys = (isFirst: boolean) => Promise<readonly TokenKeyRow[]>;

export class TokenKeyRing implements TokenKeys {
  readonly #ask: ReadKeys;
  readonly #onDamaged: (id: string) => void;
  readonly #areElsewhere: boolean;
  /** Their IDs were told. */
  readonly #damaged = new Set<string>();
  #last: Reading | undefined;
  #reading: Promise<void> | undefined;
  /** Somebody waited for this reading in vain, so nobody else waits for it. */
  #isLate = false;
  #failedAt = Number.NEGATIVE_INFINITY;

  /** `onDamaged` gets the ID of a key once, and never its value. `areElsewhere`: in another database than the tokens. */
  constructor(ask: ReadKeys, onDamaged: (id: string) => void, areElsewhere = false) {
    this.#ask = ask;
    this.#onDamaged = onDamaged;
    this.#areElsewhere = areElsewhere;
  }

  /** Before the first request. Without a key that is whole a server must not go on: it would refuse every token. */
  async start(): Promise<void> {
    const { rows, keys } = await this.#read(true);
    if (rows.length === 0) {
      throw new Error("This database has no key for tokens yet. Run `migrate expand`, then start the app again.");
    }
    if (keys.length === 0) {
      throw new Error("The key for tokens in the table sys_token_key is damaged. Put it back from a backup.");
    }
  }

  /** With each sign of life. */
  renew(): Promise<void> {
    this.#reading ??= this.#read(false)
      .then(() => {})
      .finally(() => {
        this.#reading = undefined;
        this.#isLate = false;
      });
    return this.#reading;
  }

  async ready(): Promise<void> {
    if (!this.isOld || this.#isLate || performance.now() - this.#failedAt < againMs) {
      return;
    }
    const late = Promise.withResolvers<void>();
    const limit = setTimeout(() => {
      this.#isLate = this.#reading !== undefined;
      late.resolve();
    }, waitMs);
    const failed = () => {
      this.#failedAt = performance.now();
    };
    await Promise.race([this.renew().catch(failed), late.promise]);
    clearTimeout(limit);
  }

  get counting(): readonly Uint8Array[] {
    return this.#known.counting;
  }

  get forSignIn(): Uint8Array {
    return this.#known.forSignIn;
  }

  get isOld(): boolean {
    if (this.#last === undefined) {
      return true;
    }
    // The counter alone stands still while the computer sleeps.
    const { counter, clock } = this.#last;
    return Math.max(performance.now() - counter, Date.now() - clock) >= oldAfterMs;
  }

  async beforeNewToken(): Promise<Uint8Array | undefined> {
    return this.#areElsewhere ? this.#sealing(await this.#ask(false)) : undefined;
  }

  async forNewToken(session: Pick<Session, "tokenKeys">): Promise<Uint8Array> {
    return this.#sealing(await session.tokenKeys());
  }

  #sealing(rows: readonly TokenKeyRow[]): Uint8Array {
    const found = this.#whole(rows).find(({ canSeal }) => canSeal);
    if (found === undefined) {
      throw new RaisedDataError("system.busy", "The key for tokens was just replaced. Try again in a minute.");
    }
    return found.bytes;
  }

  get #known(): Reading {
    if (this.#last === undefined) {
      throw new TypeError("The keys for tokens were not read yet.");
    }
    return this.#last;
  }

  async #read(isFirst: boolean) {
    // Before the question, so that nothing counts as newer than it is.
    const [counter, clock] = [performance.now(), Date.now()];
    const rows = await this.#ask(isFirst);
    const keys = this.#whole(rows);
    const newest = (keys.find(({ canSeal }) => canSeal) ?? keys[0])?.bytes ?? this.#last?.forSignIn;
    if (newest !== undefined) {
      this.#last = { keys, counting: keys.map(({ bytes }) => bytes), forSignIn: newest, counter, clock };
    }
    return { rows, keys };
  }

  /** One that is damaged takes nothing away from the others. */
  #whole(rows: readonly TokenKeyRow[]): readonly Key[] {
    return rows.flatMap(({ id, key, canSeal }): Key[] => {
      const bytes = bytesOf(key);
      if (bytes === undefined && !this.#damaged.has(id)) {
        this.#damaged.add(id);
        this.#onDamaged(id);
      }
      return bytes === undefined ? [] : [{ bytes, canSeal }];
    });
  }
}

/** No error shows any part of it. */
function bytesOf(text: string): Uint8Array | undefined {
  const key = Buffer.from(text, "base64url");
  return key.length === keyBytes && key.toString("base64url") === text ? key : undefined;
}
