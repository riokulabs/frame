// The signatures that the framework knows, and the one that an app describes itself.
import { isPlain } from "@unpublished/actions";
import type { SignatureForm } from "@unpublished/contracts";
import type { KnownScheme } from "./check-signature.ts";

const keyOfText = (secret: string) => (secret === "" ? undefined : Buffer.from(secret, "utf8"));

/** `Stripe-Signature: t=1492774577,v1=…,v1=…,v0=…`. Of its kinds, only `v1` counts. */
const stripe: KnownScheme = {
  encoding: "hex",
  signs: ["{time}", ".", "{body}"],
  keyFrom: keyOfText,
  read(header) {
    const pairs = header("stripe-signature")
      ?.split(",")
      .map((pair) => pair.trim().split("=", 2));
    const all = (name: string) => (pairs ?? []).flatMap(([key, value]) => (key === name && value ? [value] : []));
    const [time, ...others] = all("t");
    const signatures = all("v1");
    return time === undefined || others.length > 0 || signatures.length === 0 ? undefined : { time, signatures };
  },
  write: ({ signature, time }) => ({ "stripe-signature": `t=${time},v1=${signature}` }),
};

const standardWebhooks: KnownScheme = {
  encoding: "base64",
  signs: ["{id}", ".", "{time}", ".", "{body}"],
  keyFrom(secret) {
    const text = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : "";
    const key = Buffer.from(text, "base64");
    return key.length >= 24 && key.length <= 64 && key.toString("base64") === text ? key : undefined;
  },
  read(header) {
    const [id, time] = [header("webhook-id"), header("webhook-timestamp")];
    const signatures = (header("webhook-signature") ?? "").split(" ").flatMap((one) => {
      const [version, value] = one.split(",", 2);
      return version === "v1" && value ? [value] : [];
    });
    return id === undefined || time === undefined || signatures.length === 0 ? undefined : { id, time, signatures };
  },
  write: ({ signature, time, id }) => ({
    "webhook-id": id,
    "webhook-timestamp": time,
    "webhook-signature": `v1,${signature}`,
  }),
};

export const schemes: Readonly<Record<string, KnownScheme>> = { stripe, standardWebhooks };

/** What is wrong with a form, and how it is written. */
export interface FormMistake {
  readonly what: string;
  readonly fix: string;
}
const isHeader = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z\d-]{1,100}$/u.test(value);
const isTextOrNothing = (value: unknown) => value === undefined || typeof value === "string";
const known = ["header", "prefix", "encoding", "time", "id", "signs"];

/** From what the app wrote with `signature`. */
export function schemeFrom(form: unknown): { readonly scheme: KnownScheme } | FormMistake {
  if (!isPlain(form) || !hasForm(form)) {
    const fix = 'write signature({ header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" })';
    return { what: "has a signature with a wrong form", fix };
  }
  const { header: name, prefix = "", encoding, time: timeIn, id: idIn, signs = "{body}" } = form;
  const parts = signs.split(/(\{(?:id|time|body)\})/u).filter((part) => part !== "");
  const mistake = mistakeIn(parts, { "{id}": idIn, "{time}": timeIn });
  if (mistake !== undefined) {
    return mistake;
  }
  return {
    scheme: {
      encoding,
      signs: parts,
      keyFrom: keyOfText,
      read(header) {
        const value = header(name.toLowerCase());
        const [time, id] = [timeIn, idIn].map((one) => (one === undefined ? undefined : header(one.toLowerCase())));
        const isMissing = (timeIn !== undefined && time === undefined) || (idIn !== undefined && id === undefined);
        if (value === undefined || !value.startsWith(prefix) || isMissing) {
          return undefined;
        }
        return {
          signatures: [value.slice(prefix.length)],
          ...(time !== undefined && { time }),
          ...(id !== undefined && { id }),
        };
      },
      write: ({ signature, time, id }) => ({
        [name.toLowerCase()]: `${prefix}${signature}`,
        ...(timeIn !== undefined && { [timeIn.toLowerCase()]: time }),
        ...(idIn !== undefined && { [idIn.toLowerCase()]: id }),
      }),
    },
  };
}

function hasForm(form: object): form is SignatureForm {
  const { header, prefix, encoding, time, id, signs } = form as Readonly<Record<string, unknown>>;
  return (
    Object.keys(form).every((key) => known.includes(key)) &&
    isHeader(header) &&
    [time, id].every((one) => one === undefined || isHeader(one)) &&
    (encoding === "hex" || encoding === "base64") &&
    [prefix, signs].every(isTextOrNothing)
  );
}

/** One signed text may be read in one way only. Otherwise somebody could move a part of the time into the body. */
function mistakeIn(
  parts: readonly string[],
  headers: Readonly<Record<"{id}" | "{time}", string | undefined>>,
): FormMistake | undefined {
  const count = (part: string) => parts.filter((one) => one === part).length;
  if (count("{body}") !== 1) {
    return { what: 'has a signature whose "signs" does not have {body} once', fix: "write {body} there once" };
  }
  for (const part of ["{id}", "{time}"] as const) {
    if (count(part) !== (headers[part] === undefined ? 0 : 1)) {
      const name = part.slice(1, -1);
      const what = `has a signature that does not sign ${part} exactly if it names its header`;
      return { what, fix: `write ${part} once in "signs" and its header in "${name}", or neither of them` };
    }
  }
  const isPart = (part: string | undefined) => part !== undefined && /^\{(?:id|time|body)\}$/u.test(part);
  const places = parts.flatMap((part, index) => (isPart(part) ? [index] : []));
  const isApart = places.every((place, index) => {
    const next = places[index + 1];
    // Neither an ID nor a time can have such a character, so it always ends them.
    return next === undefined || /[^\w-]/u.test(parts.slice(place + 1, next).join(""));
  });
  return isApart
    ? undefined
    : {
        what: 'has a signature with two parts side by side in "signs"',
        fix: 'put a character such as "." between them',
      };
}
