import assert from "node:assert/strict";
import { test } from "node:test";
import { actsFor } from "../src/as.ts";

const ana = "019b0000-0000-7000-8000-0000000000a1";
const development = { mode: "development" } as const;

test("RFC 26 rule 36: a member is named by their ID", () => {
  assert.deepEqual(actsFor(`member:${ana}`, development), { ok: true, asker: { kind: "member", member: ana } });
});

const form = "is not in the form that this option takes.";
const wrong: [as: string, message: string][] = [
  [ana, form],
  ["geheim", form],
  ["member", form],
  ["member:", form],
  ["member:geheim", form],
  [`member:${ana.toUpperCase()}`, form],
  [`member:${ana}\n`, form],
  [`member: ${ana}`, form],
  [`Member:${ana}`, form],
  [`system:${ana}`, form],
  [`token:${ana}`, form],
  ["service:geheim", "names a service, and services do not exist yet."],
  ["service:", "names a service, and services do not exist yet."],
];
for (const [as, message] of wrong) {
  test(`(S) RFC 26 rule 36: ${JSON.stringify(as)} is refused, and not shown`, () => {
    assert.deepEqual(actsFor(as, development), {
      ok: false,
      problem: {
        code: "cli.invalid_value",
        where: ["command line: --as"],
        message: `"--as" ${message}`,
        fix: 'write "--as=member:" and the ID of a member, as "fw-dev member add" prints it.',
      },
    });
  });
}

test("(S) RFC 26 rule 38: in production each one gets the same answer, also one in a wrong form", () => {
  for (const as of [`member:${ana}`, "member:geheim", "service:import", "geheim"]) {
    assert.deepEqual(actsFor(as, { mode: "production", because: "databaseHost" }), {
      ok: false,
      problem: {
        code: "cli.sign_in_required",
        where: ['settings["core"]["databaseHost"]'],
        message:
          "This database counts as production. There, only somebody who is signed in may act for a member, and the command line cannot sign anybody in yet.",
        fix: "use a database for development. Its host, port and name, and APP__CORE__ENVIRONMENT=development, have to stand in one place, such as the file .env of the app.",
      },
    });
  }
});
