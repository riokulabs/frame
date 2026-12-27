// Giving a role and taking it away (RFC 38 rules 2, 12, 13 and 17). No code of an app or a plugin takes part.
import { type CatalogAction, type Checked, ownerRole } from "@unpublished/contracts";
import type { RoleChangeAnswer, Save } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { splitName } from "../catalog/catalog.ts";
import { type ActionFailure, failure, type OutputCheck } from "./answer.ts";
import { type ActionRequest, Ended, type World, within } from "./perform.ts";
import { isOfToken } from "./token-actions.ts";

const kinds: ReadonlyMap<string, "give" | "take"> = new Map([
  ["core.role.give", "give"],
  ["core.role.take", "take"],
]);

export const isOfRole = ({ name }: Pick<CatalogAction, "name">): boolean => kinds.has(name);

/** Only for the request itself: `find` never gives one, so no code can call it. */
export const findOfRole = ({ byName, roles }: World, name: string): CatalogAction | undefined =>
  roles !== undefined && kinds.has(name) ? byName.get(name) : undefined;

/** Rule 12, and RFC 39 rule 28, before the right: a token, an agent or a job may not do it, whatever their person may do. */
export const notInPerson = (
  action: CatalogAction,
  { asker, cause }: Pick<ActionRequest, "asker" | "cause">,
): ActionFailure | undefined =>
  (isOfRole(action) || isOfToken(action)) && !(asker.kind === "member" && (cause === "request" || cause === "command"))
    ? failure("access.person_only")
    : undefined;

const needProof = new Set(["core.role.give", "core.token.create", "core.token.replace"]);

/** Rule 13, and RFC 39 rule 29, after the right. The command line needs none: it has the password of the database. */
export const notProven = (
  { name }: CatalogAction,
  { cause, proven }: Pick<ActionRequest, "cause" | "proven">,
): ActionFailure | undefined =>
  needProof.has(name) && cause !== "command" && proven !== true ? failure("auth.step_up_required") : undefined;

/** Rule 2. A role that is gone can still be taken. */
export const noSuchRole = (
  { roles }: World,
  { name }: CatalogAction,
  values: Checked["values"],
): ActionFailure | undefined =>
  kinds.get(name) === "give" && roles?.isKnown(String(values["role"])) !== true
    ? failure("input.invalid", {
        fields: ["role"],
        faults: [{ field: "role", expected: `the name of a role of this app, or ${ownerRole}` }],
      })
    : undefined;

/** Step 10, in place of the code of an action. */
export async function changeRole(
  world: World,
  { asker }: Pick<ActionRequest, "asker">,
  {
    action,
    values,
    save,
    signal,
  }: Pick<Checked, "values"> & {
    readonly action: CatalogAction;
    readonly save: Save;
    readonly signal: AbortSignal;
  },
): Promise<OutputCheck> {
  const [kind, change] = [kinds.get(action.name), world.roles?.change];
  if (kind === undefined || change === undefined) {
    throw new TypeError(`${action.name} is no action for a role.`);
  }
  const wanted = { kind, member: String(values["member"]), role: String(values["role"]), by: asker };
  const answer = await within(signal, () => change(save, wanted));
  if (!answer.ok) {
    throw new Ended(failure(answer.code, toldOf(world.model, answer)));
  }
  return world.checkOutput(action, { changed: answer.changed });
}

/** Only the right and the names of the fields, whatever else `change` gave. */
function toldOf(
  { core, collections }: Model,
  { missing }: Extract<RoleChangeAnswer, { readonly ok: false }>,
): Pick<ActionFailure, "missing"> {
  const nameOf = (right: string, owner: string, id: string) =>
    [...core, ...collections]
      .find(({ name }) => name === splitName(right).collection)
      ?.fields.find((field) => field.owner === owner && field.id === id)?.name;
  return missing === undefined
    ? {}
    : {
        missing: missing.map(({ right, fields, history }) => ({
          right,
          ...(fields && { fields: fields.flatMap(({ owner, id }) => nameOf(right, owner, id) ?? []) }),
          ...(history && { history }),
        })),
      };
}
