// How a request becomes an action, and its outcome an answer (RFC 37 rules 2 to 16).
import type { CatalogAction, Described, EdgeAnswer, EdgeContext, EdgeRequest } from "@unpublished/sdk";
import { type Addresses, addressesOf, isAnswered, partsOf } from "./address.ts";
import { invalid, type Read, readBody } from "./body.ts";
import { answerHeaders, readKey, readVersion } from "./headers.ts";
import { readHistory } from "./history.ts";
import { readDocument, readList, readOne } from "./read.ts";

type Values = Readonly<Record<string, unknown>>;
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
  const addresses = addressesIn(ctx.described);
  const found = addresses.find(request.method, request.path);
  if (!found.ok) {
    const failed = ctx.failed({ code: found.code });
    return found.code === "request.wrong_method"
      ? { ...failed, headers: { ...failed.headers, Allow: found.allow } }
      : failed;
  }
  const { address, id } = found;
  const { route, leads } = address;
  const isClosed = (name: string) =>
    ctx.described.collections.some((one) => one.name === name) && !addresses.offers.includes(`${name}.read`);
  if (!isAnswered(address)) {
    return ctx.failed({ code: "request.unknown_address" });
  }
  if (leads.to === "action") {
    return { ...(await runAction(ctx, request, leads.action, id)), route };
  }
  if (leads.to === "list") {
    return { ...(await readList(ctx, request, leads.collection, isClosed)), route };
  }
  if (leads.to === "query") {
    return { ...(await readDocument(ctx, request, leads.collection, isClosed)), route };
  }
  if (leads.to === "one" && id !== undefined) {
    return { ...(await readOne(ctx, request, leads.collection, id)), route };
  }
  if (leads.to === "history" && id !== undefined) {
    return { ...(await readHistory(ctx, request, leads.collection, id, isClosed)), route };
  }
  return ctx.failed({ code: "request.unknown_address" });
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
  if (outcome.ok) {
    return succeeded(ctx, action, outcome);
  }
  // Only for an action of the model. Where code forgot the version, whoever sent the request can do nothing about it.
  const isMissing = outcome.code === "data.version_required" && action.source !== "code" && action.takesVersion;
  return ctx.failed(
    isMissing ? { ...outcome, message: `${outcome.message} Send it in the header If-Match, such as "7".` } : outcome,
  );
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
  const body = await readBody(ctx, request, "the input of the action");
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
