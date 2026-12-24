// Looks at the servers that a run may use, before anything is written (RFC 33 rules 2, 3 and 6).
import {
  DatabaseError,
  type DatabaseOptions,
  isEmptyDatabase,
  removeTestDatabasesOf,
  testServerOf,
} from "@unpublished/database";
import type { Difference, RunFacts } from "../run-report/run-report.ts";
import type { Place } from "./run-files.ts";

export type Tested = RunFacts["setups"][number];
interface Looked {
  readonly setup: Tested;
  readonly place?: Place;
  readonly isUsed?: true;
}

/** It only reads. A server that cannot be used is told with the code of its error. */
export async function lookAt(options: DatabaseOptions, environment: NodeJS.ProcessEnv): Promise<Looked> {
  try {
    const { name, version } = await testServerOf(options);
    if (!(await isEmptyDatabase(options))) {
      return { setup: { name, version, tried: false, why: "its database is not empty", counts: true }, isUsed: true };
    }
    const clean = (mark: string) => removeTestDatabasesOf(options, mark);
    return { setup: { name, version, tried: true, counts: true }, place: { name, version, environment, clean } };
  } catch (error) {
    if (!(error instanceof DatabaseError)) {
      throw error;
    }
    const why = `${error.code}: ${error.message}`;
    return { setup: { name: options.engine, tried: false, why, counts: true } };
  }
}

export const notEmpty: Difference = {
  code: "conformance.not_empty",
  says: "The database that a setup names is not empty, so nothing was run.",
  where: ["APP_TEST_SETUPS_FILE"],
  fix: "name an empty database. Tests make their own beside it.",
};
export const noSetup: Difference = {
  code: "test.no_setup",
  says: "There is no database server for tests.",
  where: ["APP_TEST_SETUPS_FILE"],
  fix: "write a file that lists one, and name it in this variable.",
};
