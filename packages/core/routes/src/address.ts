// The address of a route as its author writes it, such as "GET /projects/:project".
import { safeValue } from "@unpublished/contracts";

export const readingMethods: readonly string[] = ["GET", "QUERY"];
const methods: readonly string[] = [...readingMethods, "POST", "PUT", "PATCH", "DELETE"];

/** A fixed word, or a placeholder that takes any one part. */
export type AddressPart = { readonly word: string } | { readonly placeholder: string };
export interface RouteAddress {
  readonly method: string;
  readonly parts: readonly AddressPart[];
}

const mostParts = 16;
const wordForm = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/u;
/** Such as ".query" of the plugin for REST. */
const wordOfPlugin = /^\.?[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/u;
const placeholderForm = /^:[a-z][A-Za-z0-9]{0,39}$/u;

/** Behind `/w/` stands the name of a workspace, and all that begins with a dot is an address of the framework. */
export const isOfFramework = (firstPart: string | undefined): boolean =>
  firstPart === "w" || firstPart?.startsWith(".") === true;

export type AddressResult =
  { readonly address: RouteAddress } | { readonly mistake: string; readonly fix: string; readonly isTaken?: true };

/** Reads the address, or says the first thing that is wrong with it. `ofPlugin`: one that a plugin answers already. */
export function readRouteAddress(text: string, ofPlugin = false): AddressResult {
  const [method = "", path = "", ...others] = text.split(" ");
  if (!methods.includes(method) || !path.startsWith("/") || others.length > 0) {
    return {
      mistake: `has the address ${safeValue(text)}, which has another form`,
      fix: `write one of ${methods.join(", ")}, one space, and an address that begins with "/", such as "GET /hello/:name"`,
    };
  }
  const written = path === "/" ? [] : path.slice(1).split("/");
  if (isOfFramework(written[0])) {
    return {
      mistake: `has the address ${safeValue(text)}, which belongs to the framework`,
      fix: 'choose one whose first part does not begin with a dot and is not "w"',
      isTaken: true,
    };
  }
  const form = ofPlugin ? wordOfPlugin : wordForm;
  const wrong = written.find((part) => !form.test(part) && !placeholderForm.test(part));
  if (wrong !== undefined || written.length > mostParts) {
    return {
      mistake: `has an address with ${wrong === undefined ? `more than ${mostParts} parts` : `the part ${safeValue(wrong)}`}`,
      fix:
        "between two slashes stands a word of letters from a to z, digits and - . _ ~, or a colon and a name that begins " +
        'with a small letter, such as ":project". No slash stands at the end',
    };
  }
  const parts = written.map((part) => (part.startsWith(":") ? { placeholder: part.slice(1) } : { word: part }));
  const names = placeholdersOf(parts);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  return twice === undefined
    ? { address: { method, parts } }
    : { mistake: `has :${twice} twice in its address`, fix: "give each part a name of its own" };
}

export const placeholdersOf = (parts: readonly AddressPart[]): readonly string[] =>
  parts.flatMap((part) => ("placeholder" in part ? [part.placeholder] : []));

/** The same for two addresses that fit the same requests. No word can have a colon. */
export const requestShapeOf = ({ method, parts }: RouteAddress): string =>
  [method, ...parts.map((part) => ("word" in part ? part.word : ":"))].join("/");
