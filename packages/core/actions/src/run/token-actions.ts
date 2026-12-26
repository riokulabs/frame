// Making, replacing and stopping a token, and what a token may do (RFC 39 rules 11, 13, 16, 17, 20 and 27 to 29).
import type { Asker, Principal } from "@unpublished/access";
import type { CatalogAction, Checked } from "@unpublished/contracts";
import { DataError, type MadeToken, type NewToken, type Save } from "@unpublished/data";
import { type ActionFailure, failure, failureOfData, type OutputCheck } from "./answer.ts";
import { type ActionRequest, Ended, type World, within } from "./perform.ts";

export interface ReplacedToken extends MadeToken {
  readonly scope: "everything" | "read";
  /** Until when the old secret counts. */
  readonly oldEndsAt: string;
}

/** Each of them in the transaction that `save` began. The action of one that is missing stays closed. */
export interface TokenActions {
  readonly create?: (save: Save, by: Asker, token: NewToken, key?: Uint8Array) => Promise<MadeToken>;
  /**
   * The key for the seal of a new token, if it stands in another database than the tokens. It is asked before the
   * transaction: whoever holds a connection to one of the two never waits for the other.
   */
  readonly keyBefore?: () => Promise<Uint8Array | undefined>;
  /** Only for the member of the token, and only with its version of now (rules 17 and 18). */
  readonly replace?: (save: Save, by: Asker, change: TokenChange) => Promise<ReplacedToken>;
  /** Tests whether they may, once it has read whose token it is (rule 21). */
  readonly stop?: (save: Save, by: Asker, token: string) => Promise<void>;
}
export interface TokenChange {
  readonly token: string;
  readonly version: number;
  readonly oldDays: number;
}

const kinds: ReadonlyMap<string, keyof TokenActions> = new Map([
  ["core.token.create", "create"],
  ["core.token.replace", "replace"],
  ["core.token.stop", "stop"],
]);

export const isOfToken = ({ name }: Pick<CatalogAction, "name">): boolean => kinds.has(name);

/** Only for the request itself, as for a role. */
export function findOfToken({ byName, tokens }: World, name: string): CatalogAction | undefined {
  const kind = kinds.get(name);
  return kind === undefined || tokens?.[kind] === undefined ? undefined : byName.get(name);
}

/** Rule 11. Nobody may forget to pass the scope on, so this is no answer but a mistake in the program. */
export function checkScope({ asker }: Pick<ActionRequest, "asker">): void {
  if (asker.kind === "token" && asker.scope !== "everything" && asker.scope !== "read") {
    throw new TypeError('A token that asks needs its scope: "everything" or "read".');
  }
}

/** Rule 27, for every action, whatever it changes. */
export const missingScope = ({ asker }: Pick<ActionRequest, "asker">): ActionFailure | undefined =>
  asker.kind === "token" && asker.scope !== "everything" ? failure("auth.missing_scope") : undefined;

/** Rule 29. The store asks whose token it is. So here, whoever asks only has to be somebody in this workspace. */
export const mayReachToken = ({ name }: CatalogAction, asking: readonly Principal[]): boolean =>
  asking.length > 0 && (name === "core.token.replace" || name === "core.token.stop");

/** Rule 17, once the rest of the input is right. */
export const withoutVersion = ({ name }: CatalogAction, seen: Checked["seen"]): ActionFailure | undefined =>
  name === "core.token.replace" && versionIn(seen) === undefined ? failure("data.version_required") : undefined;
const versionIn = (seen: Checked["seen"]) => (seen !== undefined && "version" in seen ? seen.version : undefined);

/** Nothing for every other action. */
export async function tokenKeyBefore({ tokens }: World, action: CatalogAction): Promise<Uint8Array | undefined> {
  if (kinds.get(action.name) !== "create" || tokens?.keyBefore === undefined) {
    return undefined;
  }
  try {
    return await tokens.keyBefore();
  } catch (error) {
    throw error instanceof DataError ? new Ended(failureOfData(error, action)) : error;
  }
}

/** Step 10, in place of the code of an action. What the store refuses is said to whoever asks. */
export async function changeToken(
  world: World,
  { asker }: Pick<ActionRequest, "asker">,
  {
    action,
    save,
    signal,
    ...checked
  }: Pick<Checked, "values"> & {
    readonly seen: Checked["seen"];
    readonly action: CatalogAction;
    readonly save: Save;
    readonly signal: AbortSignal;
    readonly tokenKey?: Uint8Array | undefined;
  },
): Promise<OutputCheck> {
  try {
    return world.checkOutput(action, await within(signal, () => changed(world, asker, action, save, checked)));
  } catch (error) {
    throw error instanceof DataError ? new Ended(failureOfData(error, action)) : error;
  }
}

/** The values have the types of the catalog, because the input was checked against it. */
async function changed(
  { tokens = {} }: World,
  by: Asker,
  { name }: CatalogAction,
  save: Save,
  {
    values,
    seen,
    tokenKey,
  }: Pick<Checked, "values"> & { readonly seen: Checked["seen"]; readonly tokenKey?: Uint8Array | undefined },
): Promise<object> {
  const { create, replace, stop } = tokens;
  const kind = kinds.get(name);
  if (kind === "create" && create !== undefined) {
    const token = values as unknown as NewToken;
    const made = await (tokenKey === undefined ? create(save, by, token) : create(save, by, token, tokenKey));
    return { ...made, scope: token.scope };
  }
  const token = String(values["token"]);
  const version = versionIn(seen);
  if (kind === "replace" && replace !== undefined && version !== undefined) {
    return replace(save, by, { token, version, oldDays: Number(values["oldDays"]) });
  }
  if (kind === "stop" && stop !== undefined) {
    await stop(save, by, token);
    return {};
  }
  throw new TypeError(`${name} is no action for a token that is built.`);
}
