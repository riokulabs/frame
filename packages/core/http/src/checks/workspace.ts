// Which workspace a request means, and whether the asker is in it (RFC 36 rules 13 to 17).
import type { ReadRequest } from "../request/request.ts";

/** Whoever asks. Of `Asker`, nothing is read here. */
export type KnownAsker<Asker> =
  | { readonly kind: "user"; readonly user: string }
  | { readonly kind: "token"; readonly asker: Asker; readonly workspaceId: string };

export interface WorkspaceWays<Asker> {
  readonly workspaces: "one" | "many";
  /** Such as `*.example.com`. */
  readonly workspaceHost?: string;
  readonly publicUrl?: string;
  /** Whether `X-Workspace` counts. */
  readonly workspaceHeader: boolean;
  /** Rejects with the code `workspace.unavailable` if the list of workspaces cannot be read. */
  readonly find: (
    by: { readonly id: string } | { readonly name: string } | "only",
  ) => Promise<{ readonly id: string } | undefined>;
  readonly memberOf: (user: string, workspaceId: string) => Promise<Asker | undefined>;
  readonly report: (entry: WorkspaceMismatch) => void;
}

/** For the log alone. No answer has these IDs. */
export interface WorkspaceMismatch {
  readonly event: "workspace.mismatch";
  /** The workspace of the token. */
  readonly token: string;
  /** The one that the rest of the request names. */
  readonly named: string;
}

export type MeantWorkspace<Asker> =
  | { readonly ok: true; readonly workspaceId: string; readonly asker: Asker }
  | { readonly ok: false; readonly code: "workspace.not_found" | "workspace.unavailable" };

/** `memberOf` takes the place of the usual one, for a request that asks the database in its own way. */
export type FindMeantWorkspace<Asker> = (
  request: ReadRequest,
  who: KnownAsker<Asker>,
  memberOf?: WorkspaceWays<Asker>["memberOf"],
) => Promise<MeantWorkspace<Asker>>;

/** Takes `/w/<name>` away from the front of an address. With one workspace, it means nothing. */
export function splitWorkspace(
  path: readonly string[],
  workspaces: "one" | "many",
): { readonly name?: string; readonly rest: readonly string[] } {
  const [first, name, ...rest] = path;
  return workspaces === "many" && first === "w" && name !== undefined ? { name, rest } : { rest: path };
}

/** The same for each reason, so that nobody learns which workspaces there are. */
const notFound = { ok: false, code: "workspace.not_found" } as const;

export function makeMeantWorkspace<Asker>(ways: WorkspaceWays<Asker>): FindMeantWorkspace<Asker> {
  const { workspaces, find, report } = ways;

  /** Each way that names one. A name that no workspace can have counts too: then there is none. */
  function namedBy(request: ReadRequest, who: KnownAsker<Asker>): readonly Parameters<typeof find>[0][] {
    if (workspaces === "one") {
      return ["only"];
    }
    const names = [
      splitWorkspace(request.path, workspaces).name,
      nameInHost(request.received.get("host") ?? "", ways),
      ways.workspaceHeader ? request.received.get("x-workspace") : undefined,
    ];
    return [
      ...names.filter((name) => name !== undefined).map((name) => ({ name })),
      ...(who.kind === "token" ? [{ id: who.workspaceId }] : []),
    ];
  }

  async function look(
    request: ReadRequest,
    who: KnownAsker<Asker>,
    memberOf: WorkspaceWays<Asker>["memberOf"],
  ): Promise<MeantWorkspace<Asker>> {
    // All of them, also after one that names none (rule 16).
    const found = await Promise.all(namedBy(request, who).map(async (by) => (await find(by))?.id));
    if (who.kind === "token") {
      const named = found.find((id) => id !== undefined && id !== who.workspaceId);
      if (named !== undefined) {
        report({ event: "workspace.mismatch", token: who.workspaceId, named });
      }
    }
    const [workspaceId] = found;
    if (workspaceId === undefined || found.some((id) => id !== workspaceId)) {
      return notFound;
    }
    if (who.kind === "token") {
      return who.workspaceId === workspaceId ? { ok: true, workspaceId, asker: who.asker } : notFound;
    }
    const asker = await memberOf(who.user, workspaceId);
    return asker === undefined ? notFound : { ok: true, workspaceId, asker };
  }

  return async (request, who, memberOf = ways.memberOf) => {
    try {
      return await look(request, who, memberOf);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "workspace.unavailable") {
        return { ok: false, code: "workspace.unavailable" };
      }
      throw error;
    }
  };
}

/** The part of the host in place of the `*`. The common address names none, also if it fits. The port does not count. */
function nameInHost(
  received: string,
  { workspaceHost, publicUrl }: Pick<WorkspaceWays<unknown>, "workspaceHost" | "publicUrl">,
): string | undefined {
  const host = received.toLowerCase().replace(/:\d*$/u, "");
  if (workspaceHost === undefined || (publicUrl !== undefined && host === new URL(publicUrl).hostname)) {
    return undefined;
  }
  const [first = "", ...rest] = host.split(".");
  return first !== "" && `*.${rest.join(".")}` === workspaceHost.toLowerCase() ? first : undefined;
}
