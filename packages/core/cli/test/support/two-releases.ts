// An app with two releases: the database has both of their migrations, and the older one can still be started.
import assert from "node:assert/strict";
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { addressOf, appAfter, engine, files, setup } from "./database-app.ts";
import { runBeside } from "./program.ts";

type Field = { readonly id: string; readonly name: string; readonly type: string } & Readonly<Record<string, unknown>>;
export const customer = files["schema/customer.json"];
export const text = (name: string, more: object = {}): Field => ({ id: `fld_${name}`, name, type: "string", ...more });

type Release = readonly Field[] | { readonly takes: readonly object[] };
/** `releases`: the fields that each one adds to what a customer had before. `fill` gives those that are empty a value. */
export async function appWithReleases(t: TestContext, ...releases: readonly Release[]) {
  const { app, name, file, send } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = addressOf(name);
  const old = `${app}-old`;
  cpSync(app, old, { recursive: true });
  t.after(() => rmSync(old, { recursive: true }));
  const statement = async (sql: string) => (await send(sql)).map((row) => ({ ...row }));
  const made = [file];
  let fields: readonly Field[] = customer.fields;
  for (const [index, release] of releases.entries()) {
    const { more, takes } =
      "takes" in release ? { more: [], takes: release.takes } : { more: release, takes: undefined };
    fields = [...fields.filter(({ id }) => !more.some((one) => one.id === id)), ...more];
    writeFileSync(
      join(app, "schema/customer.json"),
      JSON.stringify({ ...customer, takes, fields: fields.map(({ fill: _, ...one }) => one) }),
    );
    const fill = more.flatMap(({ id, fill: value }) =>
      value === undefined
        ? []
        : [{ collection: { owner: "app", id: customer.id }, field: { owner: "app", id }, value }],
    );
    writeFileSync(join(app, "answers.json"), JSON.stringify({ fill }));
    for (const args of [
      ["plan", "--answers=answers.json"],
      ["finish", `--name=step-${index}`],
      ["expand", "--json"],
    ]) {
      const { status, stdout } = await runBeside(app, ["migrate", ...args], variables);
      assert.equal(status, 0, stdout);
      made.push(...(args[0] === "expand" ? JSON.parse(stdout).result.done : []));
    }
  }
  const ago = (hours: number) =>
    ({
      postgres: `clock_timestamp() - interval '${hours} hours'`,
      mariadb: `UTC_TIMESTAMP(3) - INTERVAL ${hours} HOUR`,
    })[engine];
  /** As if this migration was expanded so long ago. */
  const age = (path: string, hours: number) =>
    statement(
      `UPDATE sys_migration SET started_at = ${ago(hours)}, finished_at = ${ago(hours)}
        WHERE part = 'expand' AND name = '${path.replace(/^migrations\/|\.json$/gu, "")}'`,
    );
  /** What a run changes. */
  const journal = async () => ({
    lines: await statement(
      "SELECT migration, part, step, started_at, finished_at FROM sys_migration ORDER BY migration, part, step",
    ),
    lease: await statement("SELECT holder, expires_at FROM sys_migration_lease"),
  });
  const contract = (args: readonly string[], more: Readonly<Record<string, string>> = {}) =>
    runBeside(app, ["migrate", "contract", ...args], { ...variables, ...more });
  const target = `${name}@127.0.0.1:${setup.port}`;
  return { app, old, name, variables, made, statement, age, journal, contract, target };
}
