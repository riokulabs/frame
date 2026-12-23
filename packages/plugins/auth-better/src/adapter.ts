// The database as Better Auth sees it: the five calls that a password needs, and nothing else (RFC 45 rules 35 and 36).
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { AccountStore } from "@unpublished/sdk";

export interface Call {
  readonly store: AccountStore;
  /** The first error of the store or of this adapter. The library hides some. */
  failure?: { readonly error: unknown };
  /** Set when the store has the sign-in. */
  secret?: string;
}
/** The call that is being answered. The library gives the adapter no way to pass it on. */
export const calls = new AsyncLocalStorage<Call>();

/** What the library asks for, as far as this file reads it. The build compares all of it with the type of the library. */
interface Find {
  readonly model: string;
  readonly where: readonly { readonly value: unknown }[];
}
interface Create {
  readonly model: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** Says nothing of the values, because one of them could be an address. */
const refusal = (what: string) =>
  new Error(
    `Better Auth asked for "${what}", which a password does not need. Go back to its last version that passed the tests.`,
  );

/** The library names the type that it wants, and tests nothing. Hence `never`, which fits each. */
function answering<Request>(answer: (request: Request, call: Call) => Promise<unknown>) {
  return async (request: Request): Promise<never> => {
    const call = calls.getStore();
    if (call === undefined) {
      throw new TypeError("Better Auth asked for something outside of signUp and signIn.");
    }
    try {
      return (await answer(request, call)) as never;
    } catch (error) {
      call.failure ??= { error };
      throw error;
    }
  };
}
const refused = (name: string) =>
  answering(({ model }: { readonly model: string }) => Promise.reject(refusal(`${name} ${model}`)));

const credential = (user: string, password: string) => ({
  ...{ providerId: "credential", userId: user, accountId: user, password },
});

/** Each request is compared as a whole, so nothing that it asks for on top is passed over. */
async function findOne(request: Find, { store }: Call) {
  const address = request.where[0]?.value;
  const asked = (join: object) =>
    isDeepStrictEqual(request, { model: "user", where: [{ field: "email", value: address }], join });
  const wantsHash = asked({ account: true });
  if (typeof address !== "string" || !(wantsHash || asked({}))) {
    throw refusal(`findOne ${request.model}`);
  }
  const user = await store.userByAddress(address);
  if (user === undefined) {
    return null;
  }
  const { id, passwordHash } = user;
  const account = passwordHash === undefined ? [] : [{ id, ...credential(id, passwordHash) }];
  return { id, email: address, name: "", emailVerified: true, ...(wantsHash ? { account } : {}) };
}

async function create({ model, data }: Create, call: Call) {
  const { email, userId, password, token } = data;
  if (model === "user" && typeof email === "string") {
    return { ...data, id: await call.store.makeUser(email) };
  }
  if (model === "account" && typeof userId === "string" && typeof password === "string") {
    const { providerId, accountId } = data;
    if (isDeepStrictEqual({ providerId, userId, accountId, password }, credential(userId, password))) {
      await call.store.setPassword(userId, password);
      return { ...data, id: userId };
    }
  }
  if (model === "session" && typeof userId === "string" && typeof token === "string") {
    await call.store.makeSignIn(userId, token);
    call.secret = token;
    return { ...data, id: userId };
  }
  throw refusal(`create ${model}`);
}

const requests = {
  id: "account-store",
  findOne: answering(findOne),
  create: answering(create),
  findMany: refused("findMany"),
  count: refused("count"),
  update: refused("update"),
  updateMany: refused("updateMany"),
  delete: refused("delete"),
  deleteMany: refused("deleteMany"),
  consumeOne: refused("consumeOne"),
  incrementOne: refused("incrementOne"),
};

export const adapter = {
  ...requests,
  // Rule 36: the framework has the transaction, and repeats it.
  transaction: <Result>(work: (inside: typeof requests) => Promise<Result>) => work(requests),
};
