// Reads what a route says about signed messages, and finds every mistake at once. It runs no code of the app.
import { type Form, isPlain } from "@unpublished/actions";
import { type RouteDefinition, type SignedBy, safeValue } from "@unpublished/contracts";
import { readingMethods } from "../address.ts";
import type { InputForm } from "../input.ts";
import type { WrittenRoute } from "../read-route.ts";
import type { KnownScheme } from "./check-signature.ts";
import { type FormMistake, schemeFrom, schemes } from "./schemes.ts";

/** What a message says that was signed. */
export interface MessageForCode {
  readonly body: unknown;
  readonly id: string | undefined;
}
type OfMessage = (message: MessageForCode) => unknown;

export interface KnownSigned {
  readonly scheme: KnownScheme;
  /** Where the secret is, such as "env:STRIPE_SECRET". */
  readonly secret: string;
  readonly ignore?: OfMessage;
  readonly workspace?: OfMessage;
  /** Without it, each message counts by itself. */
  readonly once?: OfMessage;
}

export const isSignedBy = (value: unknown): value is SignedBy =>
  isPlain(value) && "scheme" in value && isPlain(value.scheme) && "secret" in value;
export const ofMessage = (expected: string): Form => ({ expected, fits: (value) => typeof value === "function" });

interface MaybeSigned extends Pick<WrittenRoute, "report" | "address" | "good" | "at"> {
  readonly body: InputForm | undefined;
}

export function readSigned(route: MaybeSigned): KnownSigned | undefined {
  const { report, good, at } = route;
  const from = good.get("from");
  if (!isSignedBy(from)) {
    refuseWithoutSignature(route);
    return undefined;
  }
  const result = schemeOf(from.scheme);
  if ("what" in result) {
    report.refuse(at("from"), result.what, result.fix);
  }
  checkParts(route);
  return "what" in result
    ? undefined
    : {
        scheme: result.scheme,
        secret: String(from.secret),
        ...codeIn(good, "ignore"),
        ...codeIn(good, "workspace"),
        ...codeIn(good, "once"),
      };
}

function codeIn(
  good: MaybeSigned["good"],
  part: "ignore" | "workspace" | "once",
): Partial<Record<typeof part, OfMessage>> {
  const code = good.get(part);
  return typeof code === "function" ? { [part]: code as OfMessage } : {};
}

function refuseWithoutSignature({ report, good, at, body }: MaybeSigned): void {
  for (const part of (["ignore", "workspace", "once"] as const).filter((one) => good.has(one))) {
    report.refuse(at(part), "is only for signed messages", "take it out, or write from: signed(...)");
  }
  if (body !== undefined && "schema" in body && body.isUnchecked) {
    report.refuse(at("body"), "is unchecked, and anybody could have written it", "say what it has to be");
  }
}

/** What a signed route needs, and what cannot stand beside each other. */
function checkParts({ report, address, good, at }: MaybeSigned): void {
  if (address !== undefined && readingMethods.includes(address.method)) {
    report.refuse(at("from"), `stands at a route with ${address.method}, which changes nothing`, "take POST");
  }
  if (!good.has("writes")) {
    if (good.has("once")) {
      const fix = 'write what the route changes in "writes", also if that is only a job in "later"';
      report.refuse(at("once"), "is only for a route that changes records. The ID is saved with the change", fix);
    }
    return;
  }
  if (!good.has("runsAs")) {
    const fix = "name the role that may do the action and change the records";
    report.refuse(at("runsAs"), "is missing. Nobody is signed in who could have a right", fix);
  }
  if (!good.has("once")) {
    const fix = "give the ID of the message, or write once: false if each message counts by itself";
    report.refuse(at("once"), "is missing. Senders send a message again if they get no answer", fix);
  }
}

function schemeOf({ scheme, form }: SignedBy["scheme"]): { readonly scheme: KnownScheme } | FormMistake {
  const known = Object.hasOwn(schemes, scheme) ? schemes[scheme] : undefined;
  if (known !== undefined) {
    return { scheme: known };
  }
  return scheme === "signature"
    ? schemeFrom(form)
    : { what: `has the unknown scheme ${safeValue(scheme)}`, fix: "take stripe, standardWebhooks or signature" };
}

/** The setting that a route of a plugin names as the place of its secret. Nothing for every other text. */
export const settingNamedBy = (secret: string): string | undefined => /^setting:(\S+)$/u.exec(secret)?.[1];

/** By which its secret is found. Two plugins can have a setting of the same name. */
export const secretKey = (plugin: string | undefined, secret: string): string =>
  plugin === undefined ? secret : `${plugin}:${secret}`;

/** Where the secret of a route is, if it takes signed messages. */
export function secretNamedBy({ written }: RouteDefinition): string | undefined {
  const from = isPlain(written) && "from" in written ? written.from : undefined;
  return isSignedBy(from) && typeof from.secret === "string" ? from.secret : undefined;
}
