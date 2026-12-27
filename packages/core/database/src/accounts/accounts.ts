// The door of this folder: what `control-plane` gets for users, links and sign-ins (RFC 45 rule 38), and for tries.
import { type Database, poolOf } from "../connect/connect.ts";
import { type Calls, inTransaction, type Session, sessionsOn } from "../transaction/transaction.ts";
import { type FoundLink, findLink, putLink, useLink } from "./links.ts";
import { type Send, sendTo } from "./send.ts";
import { addSignIn, type FoundSignIn, findSignIns, removeSignIn, removeSignInsOf } from "./sign-ins.ts";
import { addUser, type FoundUser, lockPassword, setPassword, userByAddress } from "./users.ts";

export type { FoundLink, LinkKind } from "./links.ts";
export { onBoth, placesFor, sendTo } from "./send.ts";
export type { FoundSignIn } from "./sign-ins.ts";
export { type Tries, triesOf } from "./tries.ts";
export type { FoundUser } from "./users.ts";

/** They take values, and never a statement or the name of a table. A database that is away is an error, not "nobody". */
export interface AccountRows {
  /** `address` has to be checked and made small already (rule 5). */
  userByAddress(address: string): Promise<FoundUser | undefined>;
  /** Gives the ID. If the address has a user, it fails, and so does its transaction. */
  addUser(address: string): Promise<string>;
  setPassword(user: string, hash: string): Promise<void>;
  /** An older link of this kind for this address counts no more. */
  putLink(link: FoundLink, secret: string): Promise<void>;
  /** `undefined`: unknown, used, replaced or too old. */
  findLink(secret: string): Promise<FoundLink | undefined>;
  /** The same, and the link is gone, unless the transaction is undone. */
  useLink(secret: string): Promise<FoundLink | undefined>;
  addSignIn(user: string, secret: string): Promise<void>;
  /** `undefined`: unknown, closed or ended. */
  findSignIn(secret: string): Promise<FoundSignIn | undefined>;
  /** The same for up to 200, in their order, with one statement. */
  findSignIns(secrets: readonly string[]): Promise<readonly (FoundSignIn | undefined)[]>;
  /** Whether there was one. */
  removeSignIn(secret: string): Promise<boolean>;
  removeSignInsOf(user: string): Promise<void>;
  /** The hash as it is now. Nobody else changes it before the transaction ends (RFC 51 rule 18). */
  lockPassword(user: string): Promise<string | undefined>;
  /**
   * What the same transaction writes in one workspace. Only in an app with one: then its records stand in this database.
   * The rows of accounts come first, so that two transactions never wait for each other.
   */
  inWorkspace<T>(workspaceId: string, work: (session: Session) => Promise<T>): Promise<T>;
}

/** Called here, each one takes a connection for itself and gives it back. A lock would be gone at once, so it is not here. */
export interface Accounts extends Omit<AccountRows, "lockPassword" | "removeSignIn" | "inWorkspace"> {
  /** Succeeds also if there was none, and only if this process still has the right tables. */
  removeSignIn(secret: string): Promise<void>;
  /** All of it or nothing. After a conflict, `run` is called again (RFC 16 rule 18). */
  transaction<T>(run: (rows: AccountRows) => Promise<T>): Promise<T>;
}

const rowsOn = (send: Send, sessionOf: (workspaceId: string) => Session): AccountRows => ({
  userByAddress: (address) => userByAddress(send, address),
  addUser: (address) => addUser(send, address),
  setPassword: (user, hash) => setPassword(send, user, hash),
  putLink: (link, secret) => putLink(send, link, secret),
  findLink: (secret) => findLink(send, secret),
  useLink: (secret) => useLink(send, secret),
  addSignIn: (user, secret) => addSignIn(send, user, secret),
  findSignIn: async (secret) => (await findSignIns(send, [secret]))[0],
  findSignIns: (secrets) => findSignIns(send, secrets),
  removeSignIn: (secret) => removeSignIn(send, secret),
  removeSignInsOf: (user) => removeSignInsOf(send, user),
  lockPassword: (user) => lockPassword(send, user),
  inWorkspace: (workspaceId, work) => work(sessionOf(workspaceId)),
});

/** `database` is that of the directory (RFC 35 rule 2). */
export function accountsOf(database: Database): Accounts {
  const pool = poolOf(database);
  const { engine } = database;
  const sessionOf = sessionsOn(engine);
  const within = <T>(kind: keyof Calls, run: (rows: AccountRows) => Promise<T>) =>
    inTransaction(engine, pool, kind, (query, work) =>
      run(rowsOn(sendTo(engine, query, work), (workspaceId) => sessionOf(workspaceId, query, work))),
    );
  return {
    transaction: (run) => within("transaction", run),
    userByAddress: (address) => within("read", (rows) => rows.userByAddress(address)),
    addUser: (address) => within("transaction", (rows) => rows.addUser(address)),
    setPassword: (user, hash) => within("transaction", (rows) => rows.setPassword(user, hash)),
    putLink: (link, secret) => within("transaction", (rows) => rows.putLink(link, secret)),
    findLink: (secret) => within("read", (rows) => rows.findLink(secret)),
    useLink: (secret) => within("transaction", (rows) => rows.useLink(secret)),
    addSignIn: (user, secret) => within("transaction", (rows) => rows.addSignIn(user, secret)),
    findSignIn: (secret) => within("read", (rows) => rows.findSignIn(secret)),
    findSignIns: (secrets) => within("read", (rows) => rows.findSignIns(secrets)),
    removeSignIn: async (secret) => {
      const remove = () => within("transaction", (rows) => rows.removeSignIn(secret));
      if (!(await remove())) {
        // This process can have stood still right before the statement, while the accounts moved to a control database. The
        // sign-in would go on there. Before each use of a connection, a process that was silent looks whether they moved.
        await remove();
      }
    },
    removeSignInsOf: (user) => within("transaction", (rows) => rows.removeSignInsOf(user)),
  };
}
