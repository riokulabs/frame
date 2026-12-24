// Makes and tests passwords with functions of Better Auth, which reaches nothing but the store of the call (RFC 45).
import { randomBytes } from "node:crypto";
import type { AuthProvider, PasswordCall } from "@unpublished/sdk";
import { APIError } from "better-auth/api";
import { hashPassword } from "better-auth/crypto";
import { betterAuth } from "better-auth/minimal"; // Without the part that opens a database.
import { adapter, type Call, calls } from "./adapter.ts";

const { api } = betterAuth({
  database: () => adapter,
  emailAndPassword: { enabled: true, minPasswordLength: 15, maxPasswordLength: 512 },
  // Rule 37. It is needed to start, and signs only a cookie that nobody gets. Without `secrets` and `baseURL`, the library
  // would read them from the environment.
  secrets: [{ version: 1, value: randomBytes(32).toString("hex") }],
  baseURL: "http://localhost",
  session: { cookieCache: { enabled: false } },
  rateLimit: { enabled: false },
  logger: { disabled: true },
  // The environment can switch the messages home on, whatever `enabled` says. With `debug` the library writes them to its log
  // instead of sending them, at a level that is not shown.
  telemetry: { enabled: false, debug: true },
});

/** `no` is the code of the library for the answer `undefined`. */
async function secretOf(store: PasswordCall["store"], no: string, ask: () => Promise<unknown>) {
  const call: Call = { store };
  let error: unknown;
  try {
    await calls.run(call, ask);
  } catch (thrown) {
    error = thrown;
  }
  if (call.failure !== undefined) {
    throw call.failure.error; // Whatever the library made of it.
  }
  if (error !== undefined) {
    if (error instanceof APIError && error.body?.code === no) {
      return undefined;
    }
    throw error;
  }
  if (call.secret === undefined) {
    throw new Error("Better Auth said yes, but made no sign-in.");
  }
  return call.secret;
}

export const provider: AuthProvider = {
  signUp: (_ctx, { store, address, password }) =>
    secretOf(store, "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", () =>
      api.signUpEmail({ body: { email: address, password, name: "" } }),
    ),
  signIn: (_ctx, { store, address, password }) =>
    secretOf(store, "INVALID_EMAIL_OR_PASSWORD", () => api.signInEmail({ body: { email: address, password } })),
  hash: (_ctx, { password }) => hashPassword(password),
};
