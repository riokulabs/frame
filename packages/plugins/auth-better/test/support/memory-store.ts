// A store in memory that writes down each call. It refuses nothing that the real one would take.
import type { AccountStore, PluginContext } from "@unpublished/sdk";

export const user = "019b0000-0000-7000-8000-00000000000a";
/** The provider reads nothing from it. */
export const ctx = {} as PluginContext;

export function memoryStore(known: Record<string, { id: string; passwordHash?: string }> = {}) {
  const calls: string[][] = [];
  const secrets: string[] = [];
  const store: AccountStore = {
    userByAddress: async (address) => {
      calls.push(["userByAddress", address]);
      return known[address];
    },
    makeUser: async (address) => {
      calls.push(["makeUser", address]);
      known[address] = { id: user };
      return user;
    },
    setPassword: async (id, passwordHash) => {
      calls.push(["setPassword", id]);
      for (const one of Object.values(known).filter((each) => each.id === id)) {
        one.passwordHash = passwordHash;
      }
    },
    makeSignIn: async (id, secret) => {
      calls.push(["makeSignIn", id]);
      secrets.push(secret);
    },
  };
  return { store, calls, secrets, known };
}
