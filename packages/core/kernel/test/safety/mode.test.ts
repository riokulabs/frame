import assert from "node:assert/strict";
import { test } from "node:test";
import { type CoreValues, modeOf, type Origins, type Place } from "@unpublished/kernel";

const local = {
  ...{ environment: "development", databaseHost: "db.example.com", databasePort: 5432, databaseName: "helpdesk" },
} satisfies CoreValues;
const outside: Place[] = ["variables", ".env", "settings file"];
const places: Place[] = [...outside, "app.config.json"];
/** All four settings from one place. */
const all = (place: Place) =>
  ({ environment: place, databaseHost: place, databasePort: place, databaseName: place }) satisfies Origins;
const development = { mode: "development" };
const production = (because: string) => ({ mode: "production", because });
const { databaseHost: _, databaseName: __, ...noTarget } = local;

test("RFC 31 rule 1: only the word `development` with a target from the same place gives development", () => {
  for (const place of outside) {
    assert.deepEqual(modeOf(local, all(place)), development);
  }
  const { environment: ___, ...noWord } = local;
  assert.deepEqual(modeOf(noWord, all(".env")), production("environment"));
  for (const environment of ["test", "production", "Development", " development", "development ", "dev", ""]) {
    assert.deepEqual(modeOf({ ...local, environment }, all(".env")), production("environment"), environment);
    assert.deepEqual(modeOf({ environment }, { environment: ".env" }), production("environment"), environment);
  }
});

test("RFC 26 rule 27: a host, a port or a name from another place gives production, and is named", () => {
  for (const setting of ["databaseHost", "databasePort", "databaseName"] as const) {
    for (const place of outside) {
      for (const other of places.filter((one) => one !== place)) {
        assert.deepEqual(modeOf(local, { ...all(place), [setting]: other }), production(setting));
      }
    }
  }
  // Of several, the first in this order.
  const word = { environment: ".env" } as const;
  assert.deepEqual(modeOf(local, { ...all("variables"), ...word }), production("databaseHost"));
  assert.deepEqual(modeOf(local, { ...all("variables"), ...word, databaseHost: ".env" }), production("databasePort"));
});

test("RFC 31 rule 1: the word alone counts only if neither a host nor a name is set anywhere", () => {
  assert.deepEqual(modeOf({ environment: "development" }, { environment: "variables" }), development);
  assert.deepEqual(modeOf(noTarget, { environment: ".env", databasePort: "variables" }), development);
  for (const setting of ["databaseHost", "databaseName"] as const) {
    const values = { environment: "development", [setting]: "x" };
    assert.deepEqual(modeOf(values, { environment: ".env", [setting]: ".env" }), development);
    assert.deepEqual(modeOf(values, { environment: ".env", [setting]: "variables" }), production(setting));
    const withPort = { ...values, databasePort: 5432 };
    const from = { environment: ".env", [setting]: ".env", databasePort: "variables" } as const;
    assert.deepEqual(modeOf(withPort, from), production("databasePort"));
  }
});

test("the name of the database with the list of companies counts like that of the records", () => {
  const many = { ...local, controlDatabaseName: "list" };
  for (const place of outside) {
    assert.deepEqual(modeOf(many, { ...all(place), controlDatabaseName: place }), development);
    for (const other of places.filter((one) => one !== place)) {
      const from = { ...all(place), controlDatabaseName: other };
      assert.deepEqual(modeOf(many, from), production("controlDatabaseName"));
    }
  }
  const alone = { environment: "development", controlDatabaseName: "list" };
  const from = { environment: ".env", controlDatabaseName: "variables" } as const;
  assert.deepEqual(modeOf(alone, from), production("controlDatabaseName"));
});

test("RFC 31 rule 3: the word from `app.config.json` never gives development", () => {
  assert.deepEqual(modeOf(local, all("app.config.json")), production("environment"));
  assert.deepEqual(
    modeOf({ environment: "development" }, { environment: "app.config.json" }),
    production("environment"),
  );
});

test("a value without a place, or a place without a value, gives production", () => {
  assert.deepEqual(modeOf(local, {}), production("environment"));
  assert.deepEqual(modeOf({ environment: "development" }, {}), production("environment"));
  for (const setting of ["databaseHost", "databasePort", "databaseName"] as const) {
    const { [setting]: ___, ...others } = all(".env");
    assert.deepEqual(modeOf(local, others), production(setting));
  }
  const elsewhere = { environment: ".env", databaseHost: "variables" } as const;
  assert.deepEqual(modeOf({ environment: "development" }, elsewhere), production("databaseHost"));
});

test("NODE_ENV counts for nothing", (context) => {
  const before = process.env.NODE_ENV;
  context.after(() => {
    if (before === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = before;
    }
  });
  process.env.NODE_ENV = "development";
  assert.deepEqual(modeOf({}, {}), production("environment"));
});
