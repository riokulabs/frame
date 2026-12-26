// How the log names a route. Its author can put a secret into the address, and no report may show one.
import type { LoadedApp } from "@unpublished/contracts";

/** The method and the address, or the file of a route whose address has a secret. */
export const loggedRoute = (
  { name, file }: { readonly name: string; readonly file: string },
  { holdsSecret }: Pick<LoadedApp, "holdsSecret">,
): string => (holdsSecret(name) ? `in ${file}` : name);

/** The same for the caller, who hears no name of a file. */
export const shownRoute = (
  { name }: { readonly name: string },
  { holdsSecret }: Pick<LoadedApp, "holdsSecret">,
): string | undefined => (holdsSecret(name) ? undefined : name);
