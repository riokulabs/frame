// What the plugin that signs people in offers, and what it gets for that (RFC 45 rule 32). It has its own type, because a
// store is no plain data. So it is no capability that another plugin could use.
import type { PluginContext } from "./capabilities.ts";

export interface AuthProvider {
  /** The secret of the new sign-in. `undefined`: the address has a user. */
  signUp(ctx: PluginContext, call: PasswordCall): Promise<string | undefined>;
  /** `undefined`: wrong password or unknown address. */
  signIn(ctx: PluginContext, call: PasswordCall): Promise<string | undefined>;
  /** Makes the hash of a new password, which `signIn` can test later. It gets no store and no address (RFC 51 rule 19). */
  hash(ctx: PluginContext, call: NewPassword): Promise<string>;
}

export interface NewPassword {
  readonly password: string;
}

/** The one input of a call. */
export interface PasswordCall {
  readonly store: AccountStore;
  readonly address: string;
  readonly password: string;
}

/** Its functions belong to one call, and throw a `TypeError` after it. */
export interface AccountStore {
  userByAddress(address: string): Promise<{ readonly id: string; readonly passwordHash?: string } | undefined>;
  makeUser(address: string): Promise<string>;
  setPassword(user: string, hash: string): Promise<void>;
  /** At least 32 characters. The store keeps the hash alone, and sets the end. */
  makeSignIn(user: string, secret: string): Promise<void>;
}

/** How the framework calls the provider. The context is there already. */
export interface PasswordCheck {
  signUp(call: PasswordCall): Promise<string | undefined>;
  signIn(call: PasswordCall): Promise<string | undefined>;
  hash(call: NewPassword): Promise<string>;
}
