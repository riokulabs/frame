// How a request becomes an action, and its outcome an answer (RFC 37 rules 8 to 16).
import type { CatalogAction, Described, EdgeAnswer, EdgeContext, EdgeRequest, Failure } from "@unpublished/sdk";
import { type Addresses, addressesOf, partsOf } from "./address.ts";
import { answerHeaders, readKey, readVersion } from "./headers.ts";

type Values = Readonly<Record<string, unknown>>;
type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: Failure };

const mergePatch = "application/merge-patch+json";

const invalid = (message: string, fields?: readonly string[]) => ({
  ok: false as const,
  failure: { code: "request.invalid", message, ...(fields === undefined ? {} : { fields }) },
});

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `described` stays the same as long as the app runs, so its addresses are made once. */
const made = new WeakMap<Described, Addresses>();
function addressesIn(described: Described): Addresses {
  const known = made.get(described);
  if (known !== undefined) {
    return known;
  }
  const result = addressesOf(described);
  if (!result.ok) {
    // Going on would leave open what somebody wanted closed.
    throw new Error(result.problems.map(({ message }) => message).join("\n"));
  }
  made.set(described, result.addresses);
  return result.addresses;
}

export async function answer(ctx: EdgeContext, request: EdgeRequest): Promise<EdgeAnswer> {
  const found = addressesIn(ctx.described).find(request.method, request.path);
  if (!found.ok) {
    const failed = ctx.failed({ code: found.code });
    return found.code === "request.wrong_method"
      ? { ...failed, headers: { ...failed.headers, Allow: found.allow } }
      : failed;
  }
  const { route, leads } = found.address;
  // Reading and dry runs are not built yet. A dry run must never become a real one.
  if (leads.to !== "action" || leads.dryRun) {
    return ctx.failed({ code: "request.unknown_address" });
  }
  return { ...(await runAction(ctx, request, leads.action, found.id)), route };
}

async function runAction(
  ctx: EdgeContext,
  request: EdgeRequest,
  action: CatalogAction,
  id: string | undefined,
): Promise<EdgeAnswer> {
  const asked = await readAction(ctx, request, action, id);
  if (!asked.ok) {
    return ctx.failed(asked.failure);
  }
  const { input, key } = asked.value;
  const outcome = await ctx.run(action.name, input, key);
  return outcome.ok ? succeeded(ctx, action, outcome) : ctx.failed(outcome);
}

/** Everything that the edge refuses by itself. It is the same for everybody, and comes before the right to the action. */
async function readAction(
  ctx: EdgeContext,
  request: EdgeRequest,
  action: CatalogAction,
  id: string | undefined,
): Promise<Read<{ input: Values; key: string | undefined }>> {
  const [inAddress] = request.query;
  if (inAddress !== undefined) {
    return invalid("An action takes nothing behind the ? of its address. Its input stands in the body.");
  }
  const version = readVersion(request.headers["if-match"], action);
  if (!version.ok) {
    return version;
  }
  const key = readKey(request.headers["idempotency-key"]);
  if (!key.ok) {
    return key;
  }
  const body = await readBody(ctx, request);
  if (!body.ok) {
    return body;
  }
  const { target } = action;
  if (id !== undefined && target !== undefined && Object.hasOwn(body.value, target)) {
    return invalid(`Body: "${target}" stands in the address already. Leave it out.`, [target]);
  }
  if (Object.hasOwn(body.value, "version")) {
    return invalid('Body: the version of a record stands in the header If-Match, such as "7".', ["version"]);
  }
  const input = {
    ...body.value,
    ...(id === undefined || target === undefined ? {} : { [target]: id }),
    ...(version.value === undefined ? {} : { version: version.value }),
  };
  return { ok: true, value: { input, key: key.value } };
}

async function readBody(ctx: EdgeContext, request: EdgeRequest): Promise<Read<Values>> {
  const type = (request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  const types = request.method === "PATCH" ? ["application/json", mergePatch] : ["application/json"];
  let body: unknown;
  try {
    if ((await request.bytes()).length === 0) {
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
    return invalid("Body: expected an object with the input of the action.");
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

function succeeded(
  ctx: EdgeContext,
  action: CatalogAction,
  { output, hidden }: { readonly output: Values; readonly hidden: boolean },
): EdgeAnswer {
  if (Object.keys(action.output).length === 0 && !hidden) {
    return { status: 204 };
  }
  const collection = ctx.described.collections.find(({ name }) => action.name === `${name}.create`);
  const { Location, ...headers } = answerHeaders(action, output, (id) =>
    collection === undefined ? "" : ctx.linkTo([...partsOf(collection), id]),
  );
  return {
    status: action.name.endsWith(".create") ? 201 : 200,
    // A record of the core has no address yet (rule 5).
    headers: { "Content-Type": "application/json", ...headers, ...(Location ? { Location } : {}) },
    body: JSON.stringify(hidden ? { ...output, hidden: true } : output),
  };
}
