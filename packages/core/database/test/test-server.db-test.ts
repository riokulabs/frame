// The server says what it is (RFC 33 rule 2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { serverFrom, testServerOf } from "../src/test-server.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";

for (const engine of engines) {
  test(`${engine}: a server says its name and its version in numbers`, async (t) => {
    const { name, version } = await testServerOf(await emptyDatabase(t, engine));
    assert.equal(name, engine);
    assert.match(version, engine === "postgres" ? /^\d{2}\.\d+$/ : /^\d{2}\.\d+\.\d+$/);
  });

  test(`${engine}: a server of another kind than the setup says is refused`, async (t) => {
    const other = engine === "postgres" ? "mariadb" : "postgres";
    await assert.rejects(testServerOf({ ...(await emptyDatabase(t, engine)), engine: other }), {
      name: "DatabaseError",
    });
  });
}

test("a MariaDB is a cluster from three members on, and what stands behind the numbers is left out", () => {
  const version = "11.8.10-MariaDB-ubu2404";
  for (const [members, name] of [
    [null, "mariadb"],
    ["0", "mariadb"],
    ["2", "mariadb"],
    ["3", "galera"],
    ["5", "galera"],
  ] as const) {
    assert.deepEqual(serverFrom("mariadb", { version, members }), { name, version: "11.8.10" });
  }
  assert.deepEqual(serverFrom("postgres", { version: "16.15 (Debian 16.15-1)", members: 0 }), {
    ...{ name: "postgres", version: "16.15" },
  });
});
