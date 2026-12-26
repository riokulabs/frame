// Which server a test uses (RFC 33 rules 1, 6 and 9).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { inspect } from "node:util";
import { chosenSetup, withOwnSetups } from "../../src/app/setups.ts";

const folder = mkdtempSync(join(tmpdir(), "setups-"));
after(() => rmSync(folder, { recursive: true }));
const file = join(folder, "setups.json");
const secret = "p@ss word/1";
const postgres = {
  ...{ engine: "postgres", host: "127.0.0.1", port: 5433, database: "empty", user: "tester", password: secret },
};
const mariadb = { engine: "mariadb", host: "db.example.com", database: "empty", user: "root", password: "", ca: "PEM" };

/** Without a text, the file stays as it is. */
function choose(content: unknown, place?: string) {
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  return chosenSetup({ APP_TEST_SETUPS_FILE: file, ...(place !== undefined && { APP_TEST_SETUP: place }) });
}

function refusalOf(run: () => unknown): Error & { code?: string } {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error);
    const shown = [inspect(error), encodeURIComponent(secret)];
    assert.equal(shown[0]?.includes(secret) || shown[0]?.includes(String(shown[1])), false, "It shows the password.");
    return error;
  }
  return assert.fail("It was accepted.");
}

test("RFC 33 rules 1 and 9: a setup is read from the file, the first one unless another is named", () => {
  const { password, ...first } = choose([postgres, mariadb]);
  assert.deepEqual(first, {
    ...{ engine: "postgres", host: "127.0.0.1", port: 5433, name: "empty", user: "tester", tls: false },
  });
  assert.equal(password?.reveal(), secret);
  const { password: none, ...second } = choose([postgres, mariadb], "2");
  assert.deepEqual(second, {
    ...{ engine: "mariadb", host: "db.example.com", name: "empty", user: "root", tls: { ca: "PEM" } },
  });
  assert.equal(none?.reveal(), "");
  assert.equal(choose([postgres, mariadb], "1").engine, "postgres");
});

test("RFC 33 rule 6: without a setup the code is test.no_setup", () => {
  for (const environment of [{}, { APP_TEST_SETUPS_FILE: "" }]) {
    assert.equal(refusalOf(() => chosenSetup(environment)).code, "test.no_setup");
  }
  assert.equal(refusalOf(() => choose([])).code, "test.no_setup");
});

test("RFC 33 rule 1: the list of the app itself counts if the variable names none, and the variable wins", () => {
  const app = mkdtempSync(join(folder, "app-"));
  assert.deepEqual(withOwnSetups(app, { A: "a" }), { A: "a" });
  const own = join(app, ".env.tests.json");
  writeFileSync(own, JSON.stringify([postgres]));
  assert.equal(chosenSetup(withOwnSetups(app, {})).port, 5433);
  // What a process of the kit gets.
  assert.deepEqual(withOwnSetups(app, { A: "a", APP_TEST_SETUPS_FILE: "" }), { A: "a", APP_TEST_SETUPS_FILE: own });
  assert.deepEqual(withOwnSetups(app, { APP_TEST_SETUPS_FILE: file }), { APP_TEST_SETUPS_FILE: file });
});

test("RFC 33 rule 9: a place that is none is named, and the first setup is not taken in silence", () => {
  for (const place of ["", "0", "3", "-1", "1.5", "two", " 1", "1e0", "01"]) {
    const { message } = refusalOf(() => choose([postgres, mariadb], place));
    assert.match(
      message,
      /^APP_TEST_SETUP is ".*", and has to be a place in the list of .+setups\.json: 1 to 2\.$/,
      place,
    );
  }
});

test("(S) a file that cannot be read is named by its path, without what stands in it", () => {
  const missing = join(folder, "missing.json");
  assert.match(refusalOf(() => chosenSetup({ APP_TEST_SETUPS_FILE: missing })).message, /missing\.json.*ENOENT/);
  for (const content of [
    ...[`[{ "password": "${secret}" `, `[{ "password": "${secret}", }]`, `${secret}`, "{}", "null", `["${secret}"]`],
    ...[[postgres, { ...postgres, engine: secret }], [{ ...postgres, port: secret }], [{ ...postgres, port: 0 }]],
    ...[[{ ...postgres, database: undefined }], [{ ...postgres, password: [secret] }], [{ ...postgres, user: "" }]],
    ...[[{ ...postgres, [secret]: true }], `[{ "password": "a", "password": "${secret}" }]`],
  ]) {
    assert.match(refusalOf(() => choose(content)).message, /setups\.json/, JSON.stringify(content));
  }
  assert.match(refusalOf(() => choose([postgres, { ...postgres, port: "1" }])).message, /setup 2.*"port"/);
});

test("(S) RFC 33: without a certificate, a setup is on this computer", () => {
  const { ca: _, ...open } = mariadb;
  assert.match(refusalOf(() => choose([open])).message, /setup 1.*"ca"/);
  for (const host of ["localhost", "127.0.0.1", "::1"]) {
    assert.equal(choose([{ ...open, host }]).tls, false);
  }
});
