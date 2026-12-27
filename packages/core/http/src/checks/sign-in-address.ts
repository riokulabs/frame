// Which addresses below `/.auth/` there are (RFC 45 rules 21, 51 and 53).
import { splitWorkspace } from "./workspace.ts";

export interface SignInAddresses {
  /** They sign in or out, and belong to no workspace. */
  readonly all: readonly string[];
  /** It says who is signed in, and asks in a workspace: `/w/acme/.auth/me`. */
  readonly me: string;
}

/** The part behind `/.auth/`, if there is such an address. */
export function signInAddress(
  path: readonly string[],
  workspaces: "one" | "many",
  known: SignInAddresses | undefined,
): string | undefined {
  const behind = ([first, address, ...others]: readonly string[]) =>
    first === ".auth" && others.length === 0 ? address : undefined;
  if (known === undefined) {
    return undefined;
  }
  return behind(splitWorkspace(path, workspaces).rest) === known.me
    ? known.me
    : known.all.find((name) => name === behind(path));
}
