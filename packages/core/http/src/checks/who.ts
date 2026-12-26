// Who asks (RFC 36 rules 22 and 23).
import type { ReadRequest } from "../request/request.ts";
import type { KnownAsker } from "./workspace.ts";

export interface Credentials {
  /** Those that hold a sign-in, by their names. Each came once. */
  readonly cookies: Readonly<Record<string, string>>;
  readonly bearer?: string;
  /** How the request names its workspace, for each way to do that. Nobody has looked yet whether there is one. */
  readonly workspaceNames: readonly (string | undefined)[];
}
export interface Nobody {
  readonly kind: "nobody";
  /** `system.busy`: nobody can say it now. */
  readonly code: `auth.${string}` | "system.busy";
  readonly message?: string;
}
export type Who<Asker> = KnownAsker<Asker> | Nobody;
export type WhoAsks<Asker> = (credentials: Credentials) => Promise<Who<Asker>>;

export const twice = "The cookie of a sign-in is there twice. Delete the cookies of this app, and sign in again.";

const isSignIn = (names: readonly string[]) => (cookie: ReadRequest["cookies"][number]) => names.includes(cookie[0]);

const bringsSignIn = ({ cookies, bearer }: ReadRequest, names: readonly string[]): boolean =>
  bearer !== undefined || cookies.some(isSignIn(names));

/** A page under a neighbour's host can set a second cookie, and nobody can tell which is right. */
export function refusedTwice({ cookies }: ReadRequest, names: readonly string[]): Nobody | undefined {
  const given = cookies.filter(isSignIn(names));
  const isTwice = new Set(given.map(([name]) => name)).size < given.length;
  return isTwice ? { kind: "nobody", code: "auth.required", message: twice } : undefined;
}

/** Whoever brings nothing is nobody, and nothing is looked up. */
export async function whoIs<Asker>(
  request: ReadRequest,
  names: readonly string[],
  whoAsks: WhoAsks<Asker>,
  workspaceNames: readonly (string | undefined)[],
): Promise<Who<Asker>> {
  if (!bringsSignIn(request, names)) {
    return { kind: "nobody", code: "auth.required" };
  }
  const refused = refusedTwice(request, names);
  if (refused !== undefined) {
    return refused;
  }
  const given = request.cookies.filter(isSignIn(names));
  const { bearer } = request;
  return whoAsks({ cookies: Object.fromEntries(given), workspaceNames, ...(bearer === undefined ? {} : { bearer }) });
}
