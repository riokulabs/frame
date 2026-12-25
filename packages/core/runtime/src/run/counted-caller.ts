// Who counts as one where requests are counted.
import type { Asker } from "@unpublished/access";
import { networkOf } from "@unpublished/control-plane";

/** A token has a count of its own, beside that of its member. `sender` is asked only where nobody is signed in. */
export function countedAs(asker: Asker | undefined, sender: () => string): string {
  if (asker === undefined) {
    return `sender ${networkOf(sender())}`;
  }
  return asker.kind === "token" || asker.kind === "service" ? `token ${asker.token}` : JSON.stringify(asker);
}
