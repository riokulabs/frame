// Which workspace a request means, and whether the asker is in it (RFC 36 rules 13 to 17).
import type { ReadRequest } from "../request/request.ts";

/** Whoever asks. Of `Asker`, nothing is read here. */
export type KnownAsker<Asker> =
  | { readonly kind: "user"; readonly user: string }
  | { readonly kind: "token"; readonly asker: Asker; readonly workspaceId: string };

type KnownToken<Asker> = Extract<KnownAsker<Asker>, { readonly kind: "token" }>;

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

/** For a request without anybody who asks. */
export type NamedWorkspace =
  { readonly ok: true; readonly workspaceId: string } | Extract<MeantWorkspace<never>, { readonly ok: false }>;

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

type Ways = Omit<WorkspaceWays<unknown>, "memberOf" | "report">;

/** The ID for each way that names one, or nothing where there is none. They are all asked, also after such a one. */
async function idsNamedBy(
  request: ReadRequest,
  { workspaces, find, ...ways }: Ways,
  token?: { readonly workspaceId: string },
): Promise<readonly (string | undefined)[]> {
  const names = [
    splitWorkspace(request.path, workspaces).name,
    nameInHost(request.received.get("host") ?? "", ways),
    ways.workspaceHeader ? request.received.get("x-workspace") : undefined,
  ];
  // A name that no workspace can have counts too: then there is none.
  const all: Parameters<typeof find>[0][] =
    workspaces === "one"
      ? ["only"]
      : [
          ...names.filter((name) => name !== undefined).map((name) => ({ name })),
          ...(token ? [{ id: token.workspaceId }] : []),
        ];
  return Promise.all(all.map(async (by) => (await find(by))?.id));
}

const theOneIn = ([id, ...others]: readonly (string | undefined)[]): string | undefined =>
  others.every((other) => other === id) ? id : undefined;

async function unlessAway<Found>(look: () => Promise<Found>) {
  try {
    return await look();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "workspace.unavailable") {
      return { ok: false, code: "workspace.unavailable" } as const;
    }
    throw error;
  }
}

/** The workspace of a request for a route that is open to anybody. */
export const makeNamedWorkspace =
  (ways: Ways) =>
  (request: ReadRequest): Promise<NamedWorkspace> =>
    unlessAway(async () => {
      const workspaceId = theOneIn(await idsNamedBy(request, ways));
      return workspaceId === undefined ? notFound : { ok: true, workspaceId };
    });

export function makeMeantWorkspace<Asker>(ways: WorkspaceWays<Asker>): FindMeantWorkspace<Asker> {
  /** Its own workspace counts, and the request may not name another one. */
  function ofToken(found: readonly (string | undefined)[], token: KnownToken<Asker>): MeantWorkspace<Asker> {
    const { workspaceId, asker } = token;
    const named = found.find((id) => id !== undefined && id !== workspaceId);
    if (named !== undefined) {
      ways.report({ event: "workspace.mismatch", token: workspaceId, named });
    }
    return theOneIn(found) === workspaceId ? { ok: true, workspaceId, asker } : notFound;
  }

  async function look(
    request: ReadRequest,
    who: KnownAsker<Asker>,
    memberOf: WorkspaceWays<Asker>["memberOf"],
  ): Promise<MeantWorkspace<Asker>> {
    if (who.kind === "token") {
      return ofToken(await idsNamedBy(request, ways, who), who);
    }
    const workspaceId = theOneIn(await idsNamedBy(request, ways));
    if (workspaceId === undefined) {
      return notFound;
    }
    const asker = await memberOf(who.user, workspaceId);
    return asker === undefined ? notFound : { ok: true, workspaceId, asker };
  }

  return (request, who, memberOf = ways.memberOf) => unlessAway(() => look(request, who, memberOf));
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
