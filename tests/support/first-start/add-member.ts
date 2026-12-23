// Makes somebody who has signed up a member of the help desk: node add-member.ts <address> <role>
import { addMember, MemberError, makeAccounts, makeDefaultWorkspace } from "@unpublished/control-plane";
import { accountsOf, DatabaseError, type DatabaseOptions, openDatabase, openDirectory } from "@unpublished/database";
import { inWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

/** This file only looks somebody up. It tests no password. */
const check = { signUp: async () => undefined, signIn: async () => undefined };

async function add(options: DatabaseOptions, address: string, role: string, known: readonly string[]): Promise<string> {
  await using open = new AsyncDisposableStack();
  const database = open.adopt(await openDatabase(options), (one) => one.close());
  const directory = open.adopt(await openDirectory({ ...options, max: 1 }), (one) => one.close());
  const user = await makeAccounts({ tables: accountsOf(database), check }).userOf(address);
  const workspace = await makeDefaultWorkspace(directory, "one");
  if (user === undefined || workspace === undefined) {
    process.exitCode = 1;
    return "Nobody has signed up with this address. Nothing was changed.";
  }
  await addMember(database, workspace, { user, roles: [role], known });
  return `Added with the role ${role}.`;
}

const [address = "", role = ""] = process.argv.slice(2);
const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok || prepared.value.database === undefined) {
  process.stderr.write(prepared.ok ? "This app has no database.\n" : prepared.problems.map(inWords).join(""));
  process.exit(1);
}
// After the preparation, which says what is wrong with a file of the app.
const { agent } = await import("./access/roles.ts");
try {
  console.log(await add(prepared.value.database, address, role, [agent.name]));
} catch (error) {
  if (!(error instanceof MemberError || error instanceof DatabaseError)) {
    throw error;
  }
  process.stderr.write(`error ${error.code}\n  ${error.message}\n  Nothing was changed.\n`);
  process.exitCode = 1;
}
