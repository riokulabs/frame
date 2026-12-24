// What the functions of this folder answer, and what they take for an address and a password (RFC 45 rules 5, 6, 17 and 19).
import type { Failure } from "@unpublished/contracts";

/** What a person is told by mail (RFC 51 rule 8). */
export type AccountMail =
  | { readonly mail: "sign-up" | "new-password"; readonly to: string; readonly link: string }
  /** The address has a user, and somebody tried to sign up with it. Or its password was replaced. */
  | { readonly mail: "sign-up-taken" | "password-changed"; readonly to: string };

export type Outcome<T> = ({ readonly ok: true } & T) | ({ readonly ok: false } & Failure);
export type Refusal = Extract<Outcome<object>, { readonly ok: false }>;

/** The same for each reason, so that nobody learns which one it was. */
export const failed: Refusal = { ok: false, code: "auth.failed" };

/** To one address in an hour, of each kind (RFC 52 rule 2). */
export const mostMails = 5;

/** It does not say which limit (RFC 52 rule 8). */
export const limited: Refusal = { ok: false, code: "limit.exceeded" };
/** No place was left to compute a hash (RFC 52 rule 18). */
export const busy: Refusal = { ok: false, code: "system.busy" };

/** The value itself stands nowhere in it. */
export const wrongAddress: Refusal = {
  ...{ ok: false, code: "input.invalid", message: "This address cannot be used here.", fields: ["address"] },
  faults: [{ field: "address", expected: "an address for mail, such as ana@example.com" }],
};

const shortestPassword = 15;
/** In UTF-16 units. A longer one would only cost the time of a hash. */
export const longestPassword = 512;
export const wrongPassword: Refusal = {
  ...{ ok: false, code: "input.invalid", message: "This password cannot be used.", fields: ["password"] },
  faults: [{ field: "password", expected: `at least ${shortestPassword} characters, and at most ${longestPassword}` }],
};

/** Whether it can be a new password. An emoji counts as one character. */
export const fits = (password: string) =>
  password.length <= longestPassword && [...password].length >= shortestPassword;

const mostCharacters = 254;
const form = /^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/**
 * The address as it is kept and compared. `undefined`: nobody can have it. It is tested as it came, because
 * `toLowerCase` makes an ordinary `k` of the sign for Kelvin, and so the address of somebody else.
 */
export const addressOf = (text: string): string | undefined =>
  text.length <= mostCharacters && form.test(text) ? text.toLowerCase() : undefined;
