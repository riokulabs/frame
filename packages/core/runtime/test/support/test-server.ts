// The database server that `node --run test:db` gives a test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DatabaseOptions } from "@unpublished/database";

export interface TestServer extends Pick<DatabaseOptions, "engine" | "host" | "user"> {
  readonly port: number;
  readonly password: string;
}
const { TEST_DATABASE: one, APP_TEST_SETUPS_FILE: list } = process.env;
/** A test that runs once gets a list of both servers, and takes the first one. */
const [first = assert.fail("Run this test with: node --run test:db")]: readonly TestServer[] =
  one !== undefined ? [JSON.parse(one)] : list !== undefined ? JSON.parse(readFileSync(list, "utf8")) : [];
// The list also names a database for each.
export const testServer: TestServer = {
  ...{ engine: first.engine, host: first.host, port: first.port, user: first.user, password: first.password },
};
