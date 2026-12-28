// `member add`: lets somebody in, and in development also makes members for trying out an app (RFC 38 rules 25, 27 and 29,
// RFC 50 rule 5).
import { ownerRole, type Settings } from "@unpublished/contracts";
import { addOrGiveRoles, MemberError, UnknownPlacementError, userOf, WorkspaceError } from "@unpublished/control-plane";
import {
  accountsOf,
  type Database,
  type DatabaseOptions,
  type DirectoryRow,
  fitsWhole,
  listFits,
  newIdAt,
  openDatabase,
  openDirectory,
  readHistory,
  whileCommandRuns,
} from "@unpublished/database";
import { quoted } from "@unpublished/kernel";
import { addressOf } from "@unpublished/runtime";
import { checkValue, coreMember } from "@unpublished/schema";
import { type CliAnswer, type CliProblem, failed } from "../answer.ts";
import { forAppCode, has, inChild, isTexts } from "../child.ts";
import { appProblem } from "../database-problem.ts";
import type { Command } from "../options.ts";
import { program } from "../program.ts";
import { targetOfApp } from "../target.ts";

/** In the form that `--as` takes. */
type Added = {
  member: string;
  /** Only for a person who signed up. False if they were a member before. */
  added?: boolean;
  /** Only for whoever was a member before: the roles that they lacked and have now. */
  given?: string[];
  /** Only in production: `core.owner` is the only role that they have now. */
  isOwnerAlone?: true;
};
interface Wanted {
  readonly roles: readonly string[];
  readonly name?: string;
  /** With which somebody has signed up. Absent: a member with whom nobody signs in. */
  readonly address?: string;
  /** The name or the ID. Absent: the only one. */
  readonly workspace?: string;
}
type Mode = Extract<Awaited<ReturnType<typeof targetOfApp>>, { ok: true }>["target"]["mode"];

const patience = 60_000;
const isRoles = (value: unknown): value is { roles: string[] } => has(value, { roles: isTexts });

const invalid = (option: string, message: string, fix: string): CliProblem => ({
  ...{ code: "cli.invalid_value", where: [`command line: --${option}`], message: `"--${option}" ${message}`, fix },
});

const inactive: CliProblem = {
  ...{ code: "data.conflict", where: ["command line: --address"] },
  message: "This person is a member who is suspended or was removed. Nothing was written.",
  fix: "take another address. This command lets nobody back in.",
};

/** Nobody could sign in as this member. So in production it would only stand in the way of who is really there. */
const needsAddress = ({ because = "environment" }: Mode): CliProblem => ({
  ...{ code: "cli.sign_in_required", where: [`settings["core"]["${because}"]`] },
  message: "This database counts as production. There, a member is always a person who can sign in.",
  fix: 'add "--address=" with the address of the person. For trying out what a role may do, use a database for development.',
});

/** What was typed. No answer shows the name or the address: they are personal. */
function wantedIn({ roles, name, address, workspace }: Readonly<Record<string, unknown>>): Wanted | CliProblem {
  const names = String(roles).split(",");
  if (names.includes("")) {
    const fix = 'write the names of roles with a comma between two, such as "--roles=core.owner,agent".';
    return invalid("roles", "has a comma without a name before or after it.", fix);
  }
  const [nameField] = coreMember.fields;
  const checked = name === undefined ? undefined : checkValue(nameField, name);
  if (checked?.ok === false) {
    const message = `is not right. Expected: ${checked.faults[0]}.`;
    return invalid("name", message, "write how the member is called, or leave it out.");
  }
  return {
    roles: names,
    ...(typeof name === "string" ? { name } : {}),
    ...(typeof address === "string" ? { address } : {}),
    ...(typeof workspace === "string" ? { workspace } : {}),
  };
}

/** `addMember` does not look whether there is such a workspace, so this has to come before it. */
/** Exported for its test. */
export function workspaceIn(
  rows: readonly DirectoryRow[],
  wanted: string | undefined,
  workspaces: "one" | "many" = "one",
): { readonly id: string } | { readonly problem: CliProblem } {
  const code = "workspace.not_found";
  if (rows.length === 0) {
    const fix =
      workspaces === "many"
        ? `make one, such as with "${program} workspace create acme".`
        : `start the app once: that makes one. The command: "${program} start".`;
    return { problem: { code, where: [], message: "The app has no workspace yet.", fix } };
  }
  const found = rows.filter(
    ({ id, name, state }) => state === "active" && (wanted === undefined || wanted === id || wanted === name),
  );
  const [one, another] = found;
  if (another !== undefined) {
    const message = 'The app has more than one workspace, and "--workspace" does not say which.';
    const fix = 'write "--workspace=" and the name or the ID of one.';
    return { problem: { code: "cli.missing_value", where: ["command line"], message, fix } };
  }
  if (one === undefined) {
    const message = `The app has no workspace${wanted === undefined ? " that is ready" : ` ${quoted(wanted)}`}.`;
    const fix = 'look at the name. If the app has only one workspace, leave "--workspace" out.';
    return { problem: { code, where: ["command line: --workspace"], message, fix } };
  }
  if (one.placement !== undefined) {
    const { code, message } = new UnknownPlacementError(one);
    return { problem: { code, where: [], message, fix: "run this with a newer release of the app." } };
  }
  return { id: one.id };
}

async function workspacesOf(options: DatabaseOptions): Promise<readonly DirectoryRow[]> {
  const directory = await openDirectory(options);
  return directory.list().finally(directory.close);
}

type Person = { readonly user?: string; readonly problem?: CliProblem };
/** The ID of the user, looked up as at signing in. One text for all who are not there, so it tells nothing about them. */
async function userWith(records: Database, list: DatabaseOptions | undefined, address: string): Promise<Person> {
  const own = list && (await openDatabase({ ...list, max: 1 }));
  const user = await userOf(accountsOf(own ?? records), address).finally(() => own?.close());
  const fix = "sign up with it in the app first, up to the choice of a password. Then run this again.";
  if (user === undefined) {
    return { problem: invalid("address", "is no address with which somebody has signed up.", fix) };
  }
  return { user };
}

async function addTo(
  { controlName, ...options }: DatabaseOptions & { readonly controlName?: string },
  folder: string,
  known: readonly string[],
  wanted: Wanted,
  mode: Mode,
) {
  const list = controlName === undefined ? undefined : { ...options, name: controlName };
  const past = await readHistory(folder);
  if (!past.ok) {
    return failed<Added>(past.problems);
  }
  const database = await openDatabase(options);
  try {
    const unfit = (await listFits(database, list)) ?? (await fitsWhole(database, past.history));
    if (unfit !== undefined) {
      return failed<Added>([unfit]);
    }
    const workspace = workspaceIn(await workspacesOf(list ?? options), wanted.workspace, list ? "many" : "one");
    if ("problem" in workspace) {
      return failed<Added>([workspace.problem]);
    }
    const { roles, name, address } = wanted;
    const { problem, ...person }: Person = address === undefined ? {} : await userWith(database, list, address);
    if (problem !== undefined) {
      return failed<Added>([problem]);
    }
    const now = new Date(await database.read(workspace.id, (session) => session.now()));
    const id = newIdAt(now);
    const ended = await whileCommandRuns(database, { command: "member add", history: past.history }, () =>
      addOrGiveRoles(database, workspace.id, {
        ...{ id, now, roles, known, ...person },
        ...(name === undefined ? {} : { name }),
      }),
    );
    if ("problem" in ended) {
      return failed<Added>([ended.problem]);
    }
    const outcome = ended.value;
    if (outcome === undefined) {
      return failed<Added>([inactive]);
    }
    const about = {
      ...(address !== undefined && { added: outcome.added }),
      ...(!outcome.added && { given: [...outcome.given] }),
      ...(mode.mode === "production" && outcome.held.join() === ownerRole && { isOwnerAlone: true as const }),
    };
    return { ok: true, result: { member: `member:${outcome.member}`, ...about }, problems: [] };
  } finally {
    await database.close();
  }
}

function problemOf(error: unknown, known: readonly string[]): CliProblem {
  if (error instanceof MemberError && error.role !== undefined) {
    const names = [ownerRole, ...known.filter((role) => role !== "public")];
    return {
      code: error.code,
      where: ["command line: --roles"],
      message: `${quoted(error.role)} is no role that a member can have in this app.`,
      fix: `write names of these, with a comma between two: ${names.map(quoted).join(", ")}.`,
    };
  }
  return appProblem(error instanceof WorkspaceError ? error.cause : error, "Then run this again.");
}

/** Loads the app only once the password is there, and connects only once its roles are known. */
async function addWith(core: Settings, mode: Mode, folder: string, wanted: Wanted): Promise<CliAnswer<Added>> {
  const address = addressOf(core, false);
  if (address === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const module = new URL("./roles-in-child.js", import.meta.url);
  const loaded = await inChild({ module, folder, patience, environment: forAppCode(), isResult: isRoles });
  if (!loaded.ok || loaded.result === null) {
    return { ok: false, result: null, problems: loaded.problems }; // The child has added the commands to them.
  }
  const { roles } = loaded.result;
  try {
    return await addTo({ ...address, max: 1 }, folder, roles, wanted, mode);
  } catch (error) {
    return failed([problemOf(error, roles)]);
  }
}

const aboutGiven = (given: readonly string[]) =>
  given.length === 0
    ? "This person was a member already, with these roles. Nothing has changed."
    : `This person was a member already. Now they also have: ${given.map(quoted).join(", ")}. Their name is as before.`;
const ownerAlone =
  'An owner decides what the others may do, and opens no record. If this person also works with the app, run this again with a role for that, such as "--roles=core.owner,agent".';

export const memberAdd: Command<Added> = {
  name: "member add",
  usesDatabase: true,
  about: [
    "Add a member with roles to a workspace, and print the ID that --as takes",
    "With --address, it lets in the person who signed up with it. If they are a member already, they get those of the roles",
    "that they lack. This works in production too, also for the first owner. Without it, nobody can sign in as this member:",
    "it is for trying out what a role may do, each run makes a new one, and it works only with a database for development.",
    "It runs the code of the app and its plugins, and sends the password of the database to the host that the app names, so",
    "use it only with an app that you trust.",
  ],
  options: {
    roles: {
      ...{ type: "string", needed: true },
      help: "The names of its roles, with a comma between two, such as core.owner,agent",
    },
    address: { type: "string", help: "The address with which this person has signed up" },
    name: { type: "string", help: "How the member is called" },
    workspace: {
      type: "string",
      help: "The name or the ID of the workspace. It may be left out if the app has only one",
    },
  },
  async run({ folder, options }) {
    const read = await targetOfApp(folder);
    if (!read.ok) {
      return failed(read.problems);
    }
    const { mode, connect } = read.target;
    // First: without an address, nothing else of what was typed is looked at in production.
    if (mode.mode !== "development" && options["address"] === undefined) {
      return failed([needsAddress(mode)]);
    }
    const wanted = wantedIn(options);
    if ("code" in wanted) {
      return failed([wanted]);
    }
    const connection = await connect();
    return connection.ok ? addWith(connection.core, mode, folder, wanted) : failed(connection.problems);
  },
  inWords: ({ member }) => [member],
  note({ given, isOwnerAlone }) {
    const lines = [...(given === undefined ? [] : [aboutGiven(given)]), ...(isOwnerAlone ? [ownerAlone] : [])];
    return lines.length === 0 ? undefined : lines.join("\n");
  },
};
