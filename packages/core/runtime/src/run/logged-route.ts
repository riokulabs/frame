// How the log names a route. Its author can put a secret into the address, and no report may show one.
import type { LoadedApp } from "@unpublished/contracts";

/** The method and the address, or the file of a route whose address has a secret. */
export const loggedRoute = (
  { name, file }: { readonly name: string; readonly file: string },
  { holdsSecret }: Pick<LoadedApp, "holdsSecret">,
): string => (holdsSecret(name) ? `in ${file}` : name);
