// The version, the repeat key and the address of a new record, as headers (RFC 37 rules 11, 12 and 14).
import type { CatalogAction } from "@unpublished/sdk";

/** What `failed` of the context takes. It names the header, and never what stood in it. */
export interface HeaderFailure {
  readonly code: "request.invalid";
  readonly message: string;
  readonly fields: readonly [string];
}
type Read<T> =
  { readonly ok: true; readonly value: T | undefined } | { readonly ok: false; readonly failure: HeaderFailure };

const refuse = (header: string, message: string): Read<never> => ({
  ok: false,
  failure: { code: "request.invalid", message: `${header}: ${message}`, fields: [header] },
});

/** The version in `If-Match`. `W/` counts for nothing: programs that pack an answer on its way put it there. */
export function readVersion(header: string | undefined, { takesVersion }: Pick<CatalogAction, "takesVersion">) {
  if (header === undefined) {
    return { ok: true, value: undefined } satisfies Read<number>;
  }
  if (!takesVersion) {
    return refuse("If-Match", "this action takes no version. Leave the header out.");
  }
  const version = Number(/^(?:W\/)?"([1-9][0-9]*)"$/.exec(header)?.[1]);
  return Number.isSafeInteger(version)
    ? ({ ok: true, value: version } satisfies Read<number>)
    : refuse("If-Match", 'write one version in quotes, such as "7".');
}

const longestKey = 190;

/** The key in `Idempotency-Key`, with quotes or without. Both give the same key. */
export function readKey(header: string | undefined): Read<string> {
  if (header === undefined) {
    return { ok: true, value: undefined };
  }
  // In quotes, a \ stands before each " and \. Without them, neither these two nor a space may be there.
  const inQuotes = /^"((?:[ !#-[\]-~]|\\["\\])*)"$/.exec(header)?.[1]?.replace(/\\(.)/g, "$1");
  const key = inQuotes ?? /^[!#-[\]-~]+$/.exec(header)?.[0] ?? "";
  return key === "" || key.length > longestKey
    ? refuse("Idempotency-Key", `write a text of 1 to ${longestKey} characters of ASCII in quotes, such as "k1".`)
    : { ok: true, value: key };
}

/**
 * `ETag` and `Location` of a good answer. `linkTo` gives the address of the record with this ID. Somebody who may not
 * see the ID of a new record gets neither.
 */
export function answerHeaders(
  { name, target }: Pick<CatalogAction, "name" | "target">,
  { id, version }: Readonly<Record<string, unknown>>,
  linkTo: (id: string) => string,
): Readonly<Record<string, string>> {
  const isNew = name.endsWith(".create");
  if (isNew ? typeof id !== "string" : target === undefined) {
    return {};
  }
  return {
    ...(typeof version === "number" ? { ETag: `"${version}"` } : {}),
    ...(isNew ? { Location: linkTo(id as string) } : {}),
  };
}
