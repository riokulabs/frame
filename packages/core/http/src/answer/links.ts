// The links that a route gives, for a page or a mail. They lead to the workspace of the request, however it was named.

export interface LinkSettings {
  readonly workspaces: "one" | "many";
  /** Such as `*.example.com`. */
  readonly workspaceHost?: string;
  readonly publicUrl?: string;
  readonly port: number;
}
/** How one request names its workspace. No link repeats the rest of its address or its `Host`. */
export interface NamedBy {
  readonly path?: string | undefined;
  readonly host?: string | undefined;
  readonly header?: string | undefined;
}
export interface Links {
  /** What stands in front of a path of the app that goes back to the same caller, such as `/w/acme`. Often nothing. */
  readonly before: string;
  /**
   * A whole address. `workspace` is the name that was found. Without it, the one that the request has, which nobody has looked
   * up. A path that names a workspace itself, such as `/w/acme/projects`, stays as it is.
   */
  linkTo(path: string, workspace?: string): string;
}

/** Anything else would be dangerous in a host: `evil.example.net#` leads to another website. */
const canBeWorkspace = (name: string): boolean => /^[a-z][a-z0-9-]{0,62}$/.test(name);

const behind = (workspace: string | undefined) =>
  workspace === undefined ? "" : `/w/${encodeURIComponent(workspace)}`;

/** `path` begins with one `/`. */
export function linksFor({ path: inPath, host, header }: NamedBy, settings: LinkSettings): Links {
  const { workspaces, workspaceHost, publicUrl, port } = settings;
  const common = publicUrl ?? `http://localhost:${port}`;
  const [asked, ...others] = [inPath, host, header].filter((name) => name !== undefined);
  // With one that no workspace can have, or two that differ, the request names none.
  const named =
    asked !== undefined && canBeWorkspace(asked) && others.every((name) => name === asked) ? asked : undefined;
  return {
    before: inPath !== undefined && canBeWorkspace(inPath) ? behind(inPath) : "",
    linkTo(path, workspace = named) {
      if (workspaces === "one" || workspace === undefined || path.startsWith("/w/")) {
        return `${common}${path}`;
      }
      // A sign-in at this host counts there alone.
      return host !== undefined && workspaceHost !== undefined
        ? `https://${workspaceHost.replace("*", workspace)}${path}`
        : `${common}${behind(workspace)}${path === "/" ? "" : path}`;
    },
  };
}
