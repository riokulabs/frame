import assert from "node:assert/strict";
import { test } from "node:test";
import { checkServer } from "../../src/connect/connect.ts";

// What the servers say about themselves: server_version_num and server_encoding, and VERSION().
test("RFC 16 rule 2: accepts PostgreSQL from 16 and MariaDB from 11.8", () => {
  for (const version of ["160000", "160016", "180001"]) {
    assert.equal(checkServer("postgres", { version, encoding: "UTF8" }), undefined, version);
  }
  for (const version of ["11.8.0-MariaDB", "11.8.3-MariaDB-ubu2404", "12.0.2-MariaDB-log", "12.3.1-MariaDB"]) {
    assert.equal(checkServer("mariadb", { version }), undefined, version);
  }
});

test("RFC 16 rule 2: refuses every other server, and names the versions that work", () => {
  const refused: [engine: "postgres" | "mariadb", server: { version: string; encoding?: string }][] = [
    ["postgres", { version: "150008", encoding: "UTF8" }],
    ["postgres", { version: "90624", encoding: "UTF8" }],
    ["mariadb", { version: "11.7.2-MariaDB" }],
    // As text, 9 comes after 11, and 11.10 before 11.8.
    ["mariadb", { version: "9.9.9-MariaDB" }],
    ["mariadb", { version: "10.11.14-MariaDB-ubu2204" }],
    // MySQL speaks the same protocol.
    ["mariadb", { version: "8.4.3" }],
    ["mariadb", { version: "12.4.0" }],
    ["mariadb", { version: "" }],
  ];
  for (const [engine, server] of refused) {
    const error = checkServer(engine, server);
    assert.equal(error?.code, "database.unsupported_server", server.version);
    assert.match(error?.message ?? "", engine === "postgres" ? /PostgreSQL .*16/ : /MariaDB .*11\.8/);
  }
  assert.equal(checkServer("mariadb", { version: "11.10.1-MariaDB" }), undefined);
});

test("RFC 16 rule 2: refuses a PostgreSQL database that is not in UTF-8, and says so", () => {
  for (const encoding of ["SQL_ASCII", "LATIN1"]) {
    const error = checkServer("postgres", { version: "160004", encoding });
    assert.equal(error?.code, "database.unsupported_server", encoding);
    assert.match(error?.message ?? "", /UTF-8/);
  }
});
