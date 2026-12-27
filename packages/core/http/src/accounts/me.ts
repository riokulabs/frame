// Says who is signed in, for a page that shows a name or its form (RFC 45 rules 51 to 62). It gives no right.
import type { Failure } from "@unpublished/contracts";
import { type FindMeantWorkspace, twoWays } from "../checks/checks.ts";
import type { ReadRequest } from "../request/request.ts";
import type { Accounts } from "./answer.ts";
import type { SignInCookie } from "./cookie.ts";

/** A member, as they may see themselves. */
export interface SeenMember {
  readonly id: string;
  readonly name?: string;
  readonly roles: readonly string[];
}
export interface MeOptions {
  readonly accounts: Pick<Accounts, "whoAsks">;
  readonly cookie: Pick<SignInCookie, "secretsIn">;
  /** Finds the member as for every request, and gives what they may see of themselves in place of an asker. */
  readonly meantMember: FindMeantWorkspace<SeenMember>;
  readonly namesIn: (request: ReadRequest) => readonly (string | undefined)[];
}
export type Me =
  | { readonly signedIn: false }
  | { readonly signedIn: true; readonly member?: SeenMember & { readonly workspace?: string } };

export function makeWhoIsSignedIn({ accounts, cookie, meantMember, namesIn }: MeOptions) {
  return async (
    request: ReadRequest,
    heardOf: (user: string) => void,
  ): Promise<{ readonly ok: true; readonly data: Me } | ({ readonly ok: false } & Failure)> => {
    const [secret, ...others] = cookie.secretsIn(request);
    if (secret !== undefined && request.bearer !== undefined) {
      return { ok: false, ...twoWays };
    }
    // Nobody can say which of two counts. A token without a cookie is that of a program, which knows who it is.
    const found =
      secret === undefined || others.length > 0 ? undefined : await accounts.whoAsks(secret, namesIn(request));
    if (found === undefined) {
      return { ok: true, data: { signedIn: false } };
    }
    heardOf(found.user);
    const meant = await meantMember(request, { kind: "user", user: found.user });
    if (meant.ok) {
      const { id, name, roles } = meant.asker;
      const workspace = meant.name;
      const member = { id, ...(name !== undefined && { name }), ...(workspace !== undefined && { workspace }), roles };
      return { ok: true, data: { signedIn: true, member } };
    }
    return meant.code === "workspace.unavailable"
      ? { ok: false, code: "system.busy" }
      : { ok: true, data: { signedIn: true } };
  };
}
