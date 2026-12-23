// Gives a test a database with people who have passwords, and a provider made up for the test.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import type { PasswordCall, PasswordCheck } from "@unpublished/contracts";
import {
  accountsOf,
  type DatabaseOptions,
  type Engine,
  makeTestDatabase,
  openDatabase,
  tablesOf,
} from "@unpublished/database";
import { makeAccounts } from "../../../src/accounts/accounts.ts";

const { TEST_DATABASE: text } = process.env;
if (text === undefined) {
  throw new Error("TEST_DATABASE is missing. Run these tests with: node --run test:db");
}
const server: { engine: Engine; host: string; port: number; user: string; password: string } = JSON.parse(text);
export const { engine } = server;

export const [ana, ben] = ["ana@example.com", "ben@example.com"];
export const [ofAna, ofBen] = ["the password of Ana", "the password of Ben"];
export const newSecret = () => randomBytes(32).toString("base64url");

type SignIn = (call: PasswordCall) => Promise<string | undefined>;
const honest: SignIn = async ({ store, address, password }) => {
  const user = await store.userByAddress(address);
  if (user === undefined || user.passwordHash !== `hash of ${password}`) {
    return undefined;
  }
  const secret = newSecret();
  await store.makeSignIn(user.id, secret);
  return secret;
};

/** Ana and Ben have passwords. `open` starts one more server of the same app. */
export async function people(t: TestContext) {
  const { host, port, user, password } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, tls: false, password: { reveal: () => password } },
    name: engine === "postgres" ? "postgres" : "mysql",
  };
  const built = tablesOf(engine, { format: 1, hash: `sha256:${"0".repeat(64)}`, core: [], collections: [] });
  assert.ok(built.ok, JSON.stringify(built));
  const { name, remove } = await makeTestDatabase(options, built.tables);
  t.after(remove);

  const open = async (signIn: SignIn = honest, more: Partial<DatabaseOptions> = {}) => {
    const database = await openDatabase({ ...options, name, max: 2, ...more });
    t.after(() => database.close(AbortSignal.timeout(2000)));
    const tables = accountsOf(database);
    const calls: PasswordCall[] = [];
    let writes = 0;
    const check: PasswordCheck = {
      signUp: () => assert.fail("Nobody signs up here."),
      signIn: (call) => {
        calls.push(call);
        return signIn(call);
      },
    };
    const transaction: typeof tables.transaction = (run) => {
      writes += 1;
      return tables.transaction(run);
    };
    const accounts = makeAccounts({ tables: { ...tables, transaction }, check });
    /** `calls` of the provider, and how often a sign-in was written. */
    return { ...accounts, tables, calls, writes: () => writes };
  };
  const first = await open();
  const add = (address: string, secret: string) =>
    first.tables.transaction(async (rows) => {
      const id = await rows.addUser(address);
      await rows.setPassword(id, `hash of ${secret}`);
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
