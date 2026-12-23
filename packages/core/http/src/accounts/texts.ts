// Reads the fields of a body for signing in: exactly those that are named, and each a text (RFC 45 rule 21).
import type { Failure } from "@unpublished/contracts";

type Texts<Name extends string> =
  { readonly ok: true; readonly texts: Readonly<Record<Name, string>> } | ({ readonly ok: false } & Failure);

/** Nothing of what came stands in the refusal, also not the name of a field that is not known: it could be a password. */
export function textsIn<Name extends string>(body: unknown, names: readonly Name[]): Texts<Name> {
  const given = typeof body === "object" && body !== null && !Array.isArray(body) ? Object.entries(body) : undefined;
  const texts = new Map(given?.filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const wrong = given === undefined ? [] : names.filter((name) => !texts.has(name));
  const isOther = given === undefined || given.some(([name]) => !names.some((known) => known === name));
  const whole = names.length === 0 ? "no fields" : `an object with ${names.join(" and ")}, and nothing else`;
  const faults = [
    ...(isOther ? [{ field: "", expected: whole }] : []),
    ...wrong.map((field) => ({ field, expected: "a text" })),
  ];
  return faults.length === 0
    ? { ok: true, texts: Object.fromEntries(texts) as Record<Name, string> }
    : { ok: false, code: "input.invalid", message: "The body is not what is needed here.", fields: wrong, faults };
}
