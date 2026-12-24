// What a command says when the database cannot be used. Never an address, an account or a text of the server.
import { DatabaseError } from "@unpublished/database";
import type { CliProblem } from "./answer.ts";

const again = "Then run this again: it goes on where it stopped.";

/** `account` is the beginning of the names of the two settings that say who opened it. Throws what is no such error. */
export function databaseProblem(error: unknown, account: "database" | "databaseMigration"): CliProblem {
  if (!(error instanceof DatabaseError)) {
    throw error;
  }
  const { code, message, cause } = error;
  const where = ['settings["core"]'];
  const reason = cause === undefined ? "" : ` The reason has the code ${cause.code}.`;
  if (code === "database.unsupported_server") {
    return { code, message, where, fix: 'do that, or name another server in "databaseHost" and "databasePort".' };
  }
  if (code !== "database.unavailable") {
    return {
      code,
      message: `${message}${reason}`,
      where,
      fix: `look in the log of the server for the reason. ${again}`,
    };
  }
  const settings = ["databaseHost", "databasePort", "databaseName", `${account}User`, `${account}Password`];
  return {
    code,
    message: `The database cannot be used now.${reason}`,
    where,
    fix: `check that it runs, and that ${settings.map((name) => `"${name}"`).join(", ")} and "databaseTls" are right. ${again}`,
  };
}
