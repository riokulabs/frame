// Which addresses the app answers itself. A server around it has the others.
import { asksWhetherReady } from "../answer/answer.ts";
import { type EdgeAddresses, splitWorkspace } from "../checks/checks.ts";
import { readAddress } from "../request/request.ts";

interface OwnAddresses {
  readonly edges: readonly EdgeAddresses[];
  readonly workspaces: "one" | "many";
  /** What may stand behind `/.auth/`. */
  readonly signInAddresses: readonly string[];
  /** In development, a link lets the developer in. */
  readonly hasLink: boolean;
}

export function makeHasAddress({ edges, workspaces, signInAddresses, hasLink }: OwnAddresses) {
  const ofEdges = edges.flatMap(({ answers }) => answers.map((address) => address.split("/").filter(Boolean)));
  return (url: string): boolean => {
    const address = readAddress(url.split("?", 1)[0] ?? "");
    if (!address.ok) {
      return false;
    }
    const [first = "", second = "", ...others] = address.path;
    const { rest } = splitWorkspace(address.path, workspaces);
    return (
      asksWhetherReady({ method: "GET", url }) ||
      (first === ".auth" && others.length === 0 && signInAddresses.includes(second)) ||
      (first === ".try" && hasLink) ||
      ofEdges.some((parts) =>
        parts.length === 0 ? rest.length === 0 : parts.every((part, index) => rest[index] === part),
      )
    );
  };
}
