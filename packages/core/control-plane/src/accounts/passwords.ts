// Refuses a new password that is easy to guess (RFC 52 rules 15 to 17).
import { commonPasswords } from "./common-passwords.ts";
import type { Refusal } from "./outcome.ts";

const longestRepeated = 8;
const shortestName = 4;
/** A password that holds a name needs that many characters beside it. */
const fewestBeside = 8;

const refusedFor = (reason: string): Refusal => ({
  ...{ ok: false, code: "input.invalid", fields: ["password"] },
  message: `This password is too easy to guess. Take another one. ${reason}`,
  faults: [{ field: "password", expected: "a password that is hard to guess" }],
});

const isCommon = refusedFor("It is on the list of common passwords.");
const isRepeated = refusedFor("It is one short text again and again.");
const isName = refusedFor("It is little more than your address or the name of the app.");

/** `undefined`: it can be used. `address` is the whole one, and `app` the name that people see. */
export function tooEasy(password: string, address: string, app: string): Refusal | undefined {
  const small = password.toLowerCase();
  if (commonPasswords.has(small)) {
    return isCommon;
  }
  if (repeats([...small])) {
    return isRepeated;
  }
  const names = [address.slice(0, address.lastIndexOf("@")), app];
  return names.some((name) => isMostly(small, name.toLowerCase())) ? isName : undefined;
}

/** The last time may be cut off. */
function repeats(characters: readonly string[]): boolean {
  for (let length = 1; length <= longestRepeated; length += 1) {
    if (characters.every((character, index) => character === characters[index % length])) {
      return true;
    }
  }
  return false;
}

function isMostly(password: string, name: string): boolean {
  const length = [...name].length;
  return length >= shortestName && password.includes(name) && [...password].length - length < fewestBeside;
}
