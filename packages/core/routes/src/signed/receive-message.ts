// Takes a signed message, in this order: the signature on the bytes as they came, what nobody needs, the form, the company
// and the ID. No code of the app runs before the signature is right.
import { RouteRefusal } from "../answer.ts";
import { checkedAddress, checkedInput, checkedQuery } from "../input.ts";
import type { FoundRoute } from "../router.ts";
import type { CheckedInputs, RouteChanges } from "../run-change.ts";
import type { ReceivedByRoute } from "../run-route.ts";
import { checkSignature, type SignatureResult } from "./check-signature.ts";
import type { KnownSigned, MessageForCode } from "./read-signed.ts";

export type WhyNotSigned = Extract<SignatureResult, { readonly ok: false }>["why"];

/** What the running app gives for signed messages. */
export interface MessageContext {
  readonly key: Uint8Array;
  readonly now: number;
  /** Counts a message whose signature is not right. Throws if there were too many of this sender. */
  refused(why: WhyNotSigned): void;
  /** Rejects if there is no such company. Without `id`, it is the one of the address. */
  companyOf(id?: string): Promise<string | undefined>;
  /** The way to the action. */
  changesIn(company: string, once: MessageId | undefined): RouteChanges;
}
export interface MessageId {
  readonly id: string;
  /** An old message is refused by its time. Without one, its ID has to be remembered for good. */
  readonly keptFor: "30 days" | "always";
}
export interface TakenMessage {
  readonly inputs: CheckedInputs;
  /** Nothing in an app without a database. */
  readonly company: string | undefined;
  /** For a route with `writes`. */
  readonly changes: RouteChanges | undefined;
}

const invalid = (message?: string) => new RouteRefusal({ code: "request.invalid", ...(message && { message }) });
/** A function of the app threw. The caller hears that the message is wrong, and the log has the error. */
export class MessageCodeFailed extends Error {}

/** Nothing for a message that nobody needs. */
export async function takeMessage(
  { route, parts }: FoundRoute,
  { scheme, ignore, workspace, once }: KnownSigned,
  request: ReceivedByRoute,
  messages: MessageContext,
): Promise<TakenMessage | undefined> {
  const received = await request.bytes();
  if ("failure" in received) {
    throw new RouteRefusal(received.failure);
  }
  const result = checkSignature(scheme, messages.key, {
    header: request.header,
    body: received.value,
    now: messages.now,
  });
  if (!result.ok) {
    messages.refused(result.why);
    throw new RouteRefusal({ code: "auth.required" });
  }
  const sent = parsed(received.value);
  const { id } = result;
  if (await answerOf(ignore, { body: sent, id })) {
    return undefined;
  }
  const inputs = {
    params: await checkedAddress(route.params, parts),
    query: await checkedQuery(route.query, request.query),
    body: await checkedBody(route.body, sent),
  };
  const message = { body: inputs.body, id };
  const company = await companyFor(workspace, message, messages);
  const keptFor = scheme.signs.includes("{time}") ? "30 days" : "always"; // With a time, a message counts for minutes only.
  const known = once && ({ id: idIn(await answerOf(once, message)), keptFor } as const);
  const changes = route.action === undefined || company === undefined ? undefined : messages.changesIn(company, known);
  return { inputs, company, changes };
}

/** As the sender meant it: of a name that stands twice, the last one counts, as everywhere in JavaScript. */
function parsed(bytes: Uint8Array): unknown {
  if (bytes.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw invalid("The body is not JSON in UTF-8.");
  }
}

async function checkedBody(form: FoundRoute["route"]["body"], sent: unknown): Promise<unknown> {
  if (form !== undefined) {
    return checkedInput("body", form, sent);
  }
  if (sent !== undefined) {
    throw new RouteRefusal({ code: "input.invalid", message: "This address takes no body." });
  }
  return undefined;
}

async function answerOf(code: KnownSigned["once"], message: MessageForCode): Promise<unknown> {
  try {
    return await code?.(Object.freeze(message));
  } catch (error) {
    throw new MessageCodeFailed("A function for signed messages failed.", { cause: error });
  }
}

async function companyFor(
  code: KnownSigned["workspace"],
  message: MessageForCode,
  messages: MessageContext,
): Promise<string | undefined> {
  if (code === undefined) {
    return messages.companyOf();
  }
  const id = await answerOf(code, message);
  if (typeof id !== "string" || id === "") {
    throw invalid("The message names no company.");
  }
  return messages.companyOf(id);
}

const longest = 190;
/** One without an ID must never count as a repeat of another one without. */
function idIn(value: unknown): string {
  const isId =
    typeof value === "string" &&
    value !== "" &&
    [...value].length <= longest &&
    value.isWellFormed() &&
    !value.includes("\0");
  if (!isId) {
    throw invalid("The message has no ID that can be remembered.");
  }
  return value;
}
