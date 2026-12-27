// How the log names whoever asked.
import type { Asker } from "@unpublished/access";

/** The kind and the ID, as the log has them. `user` is somebody who is signed in, and in no workspace of the request. */
export function loggedCaller(asker: Asker | undefined, user?: string): string {
  if (asker === undefined) {
    return user === undefined ? "nobody" : `user:${user}`;
  }
  return asker.kind === "member"
    ? `member:${asker.member}`
    : asker.kind === "token"
      ? `token:${asker.token}`
      : asker.kind;
}
