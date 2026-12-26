// Gives a test a database with people who have passwords, and a provider made up for the test.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import type { PasswordCall, PasswordCheck } from "@unpublished/contracts";
import {
  type AccountRows,
  accountsOf,
  type DatabaseOptions,
  type Engine,
  makeTestDatabase,
  openDatabase,
  type Tries,
  tablesOf,
  triesOf,
} from "@unpublished/database";
import { coreMember, hashOf } from "@unpublished/schema";
import { type AccountOptions, type From, makeAccounts } from "../../../src/accounts/accounts.ts";

const { TEST_DATABASE: text } = process.env;
if (text === undefined) {
  throw new Error("TEST_DATABASE is missing. Run these tests with: node --run test:db");
}
const server: { engine: Engine; host: string; port: number; user: string; password: string } = JSON.parse(text);
export const { engine } = server;

export const [ana, ben] = ["ana@example.com", "ben@example.com"];
export const [ofAna, ofBen] = ["the password of Ana", "the password of Ben"];
/** From where somebody asks who says nothing else. */
export const home: From = { sender: "198.51.100.7" };
/** The same in each server of a test, like `core.appKey`. */
export const keys = {
  tries: await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
  known: await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
};
export const newSecret = () => randomBytes(32).toString("base64url");

type Ask = PasswordCheck["signIn"];
const signsIn: Ask = async ({ store, address, password }) => {
  const user = await store.userByAddress(address);
  if (user === undefined || user.passwordHash !== hashOf(password)) {
    return undefined;
  }
  const secret = newSecret();
  await store.makeSignIn(user.id, secret);
  return secret;
};
const signsUp: Ask = async ({ store, address, password }) => {
  if ((await store.userByAddress(address)) !== undefined) {
    return undefined;
  }
  const user = await store.makeUser(address);
  await store.setPassword(user, hashOf(password));
  const secret = newSecret();
  await store.makeSignIn(user, secret);
  return secret;
};
interface Server extends Partial<DatabaseOptions> {
  readonly signUp?: Ask;
  readonly hash?: PasswordCheck["hash"];
  /** Stands between the code under test and the tables. */
  readonly between?: (rows: AccountRows) => AccountRows;
  readonly triesBetween?: (tries: Tries) => Tries;
  readonly failuresPerNetwork?: number;
  /** Without it, more than a test needs that is not about this limit. */
  readonly signUpsPerNetwork?: number;
  readonly comingIn?: AccountOptions["comingIn"];
}

/** Calls `after` when a statement is through. */
export function watched(rows: AccountRows, after: (name: string) => unknown): AccountRows {
  const entries = Object.entries(rows).map(([name, run]: [string, (...given: never[]) => Promise<unknown>]) => [
    name,
    async (...given: never[]) => {
      const answer = await run(...given);
      await after(name);
      return answer;
    },
  ]);
  return Object.fromEntries(entries);
}

const makesHash: PasswordCheck["hash"] = async ({ password }) => hashOf(password);

/** A server of the app in a test. */
export type Desk = Awaited<ReturnType<typeof people>>;

/** Ana and Ben have passwords. `open` starts one more server of the same app. */
export async function people(t: TestContext) {
  const { host, port, user, password } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, tls: false, password: { reveal: () => password } },
    name: engine === "postgres" ? "postgres" : "mysql",
  };
  const built = tablesOf(engine, { format: 1, hash: `sha256:${"0".repeat(64)}`, core: [coreMember], collections: [] });
  assert.ok(built.ok, JSON.stringify(built));
  const { name, remove } = await makeTestDatabase(options, built.tables);
  t.after(remove);

  const open = async (
    signIn: Ask = signsIn,
    {
      signUp = signsUp,
      hash = makesHash,
      between = (rows) => rows,
      triesBetween = (tries) => tries,
      comingIn,
      ...more
    }: Server = {},
  ) => {
    const database = await openDatabase({ ...options, name, max: 2, ...more });
    t.after(() => database.close(AbortSignal.timeout(2000)));
    const tables = accountsOf(database);
    const calls: PasswordCall[] = [];
    const hashed: unknown[] = [];
    let writes = 0;
    const check: PasswordCheck = {
      signUp: (call) => {
        calls.push(call);
        return signUp(call);
      },
      signIn: (call) => {
        calls.push(call);
        return signIn(call);
      },
      hash: (call) => {
        hashed.push(call);
        return hash(call);
      },
    };
    const transaction: typeof tables.transaction = (run) => {
      writes += 1;
      return tables.transaction((rows) => run(between(rows)));
    };
    const { failuresPerNetwork = 100, signUpsPerNetwork = 1000 } = more;
    const tries = triesBetween(triesOf(database));
    const accounts = makeAccounts({
      ...{ tables: { ...tables, transaction }, check, app: "Orchestra", tries, keys },
      ...{ failuresPerNetwork, signUpsPerNetwork, comingIn },
    });
    /** `calls` of the provider and what it got to hash, and how many transactions there were. */
    return {
      ...accounts,
      askToSignUp: (address: string, from = home) => accounts.askToSignUp(address, from),
      askForNewPassword: (address: string, from = home) => accounts.askForNewPassword(address, from),
      signIn: (address: string, password: string, older?: string, from = home) =>
        accounts.signIn(address, password, from, older),
      finish: (link: string, password: string, older?: string, from = home) =>
        accounts.finish(link, password, from, older),
      ...{ database, tables, tries, calls, hashed, writes: () => writes },
    };
  };
  const first = await open();
  const add = (address: string, secret: string) =>
    first.tables.transaction(async (rows) => {
      const id = await rows.addUser(address);
      await rows.setPassword(id, hashOf(secret));
      return id;
    });
  return { ...first, open, anaId: await add(ana, ofAna), benId: await add(ben, ofBen) };
}

/** A way to the database that can be cut, as if it were away. */
export async function wayThatCanBeCut(t: TestContext) {
  const open = new Set<Socket>();
  const way = createServer((near) => {
    const far = connect(server.port, server.host);
    for (const socket of [near, far]) {
      open.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        near.destroy();
        far.destroy();
      });
    }
    near.pipe(far).pipe(near);
  });
  await new Promise<void>((resolve) => way.listen(0, "127.0.0.1", resolve));
  const cut = () => {
    way.close();
    for (const socket of open) {
      socket.destroy();
    }
  };
  t.after(cut);
  const address = way.address();
  assert.ok(typeof address === "object" && address !== null);
  return { place: { host: "127.0.0.1", port: address.port }, cut };
}
