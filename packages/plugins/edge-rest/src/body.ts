// The body of a request, as an object (RFC 37 rules 8 and 23).
import type { EdgeContext, EdgeRequest, Failure } from "@unpublished/sdk";

type Values = Readonly<Record<string, unknown>>;
export type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: Failure };

const mergePatch = "application/merge-patch+json";

export const invalid = (message: string, fields?: readonly string[]) => ({
  ok: false as const,
  failure: { code: "request.invalid", message, ...(fields === undefined ? {} : { fields }) },
});

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `what` stands in it. Without a body, an action gets an empty input, and there is no question. */
export async function readBody(
  ctx: EdgeContext,
  request: EdgeRequest,
  what: "the input of the action" | "a question",
): Promise<Read<Values>> {
  const type = (request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  const types = request.method === "PATCH" ? ["application/json", mergePatch] : ["application/json"];
  let body: unknown;
  try {
    if ((await request.bytes()).length === 0 && what === "the input of the action") {
      return { ok: true, value: {} };
    }
    if (type === undefined || !types.includes(type)) {
      return invalid(`Header content-type: expected ${types.map((name) => `"${name}"`).join(" or ")}.`);
    }
    body = await request.json();
  } catch (error) {
    const failure = ctx.failureOf(error);
    if (failure === undefined) {
      throw error;
    }
    return { ok: false, failure };
  }
  if (!isObject(body)) {
    return invalid(`Body: expected an object with ${what}.`);
  }
  const other = type === mergePatch ? Object.keys(body).find((field) => readsOtherwise(body[field])) : undefined;
  return other === undefined
    ? { ok: true, value: body }
    : invalid(`Body: "${other}" means something else in ${mergePatch}. Send it as application/json.`, [other]);
}

/** In a merge patch, a `null` takes a part away, and `add` and `remove` would be parts of the value. */
const readsOtherwise = (value: unknown): boolean =>
  isObject(value) &&
  (Object.values(value).includes(null) || Object.hasOwn(value, "add") || Object.hasOwn(value, "remove"));
