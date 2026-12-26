// The definition of a background job, and each mistake in one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineAction, id, job as jobOf, string, target, text } from "@unpublished/contracts";
import { makeJobs } from "@unpublished/jobs";

type Model = Parameters<typeof makeJobs>[0];
const ticket: Model["collections"][number] = {
  owner: "app",
  id: "col_ticket",
  name: "ticket",
  plural: "tickets",
  scope: "workspace",
  mode: "normal",
  extendable: false,
  fields: [],
  indexes: [],
  pointedAtBy: [],
};
const model: Model = { format: 1, hash: "", collections: [ticket], core: [] };
const run = async () => {};
const least = { input: {}, run };
const cent = { digits: 2, rule: "half to even" };
const complete = { ...least, rounds: {} };
const job = (more: object = {}, name = "ticket.confirm") => jobOf(name, { ...least, ...more });
const ofApp = (...definitions: unknown[]) => ({ owner: "app", definitions });
const ofPlugin = (...definitions: unknown[]) => ({ owner: "csat", package: "@acme/csat", definitions });

/** The code and the place of each problem. */
function wrong(...authors: Parameters<typeof makeJobs>[1]) {
  const made = makeJobs(model, authors);
  return made.ok ? [] : made.problems.map(({ code, where }) => [code, ...where]);
}
const invalid = (place: string) => [["job.invalid_definition", `app: ${place}`]];

test("a job has its owner, its input and how often it is tried", () => {
  const input = { ticket: id("ticket", { required: true }), note: text() };
  const made = makeJobs(model, [
    ofApp(
      job({ input, runsAs: "robot", rounds: { net: cent } }),
      job({ tries: 1, writes: ["ticket"], calls: ["ticket.close"] }, "ticket.remind"),
      jobOf("mail_box.empty", { run, tryFor: "7 days" }), // It takes no input.
    ),
    ofPlugin(job({}, "csat.answer.send")),
  ]);
  assert.ok(made.ok, JSON.stringify(made));
  const field = { nullable: false, notEmpty: false };
  assert.deepEqual(
    [...made.jobs],
    [
      [
        "ticket.confirm",
        {
          owner: "app",
          name: "ticket.confirm",
          runsAs: "robot",
          until: { tries: 10 },
          rounds: { net: cent },
          run,
          input: {
            ticket: { ...field, type: "id", settings: { collection: "ticket" }, required: true },
            note: { ...field, type: "text", settings: {}, required: false },
          },
        },
      ],
      ["ticket.remind", { ...complete, owner: "app", name: "ticket.remind", until: { tries: 1 }, writes: ["ticket"] }],
      ["mail_box.empty", { ...complete, owner: "app", name: "mail_box.empty", until: { seconds: 604_800 } }],
      ["csat.answer.send", { ...complete, owner: "csat", name: "csat.answer.send", until: { tries: 10 } }],
    ],
  );
});

test("each entry that is missing, unknown or of another form is named with its place", () => {
  const place = "ticket.confirm";
  for (const [more, entry] of [
    [{ summary: "Tells the customer" }, "summary"],
    [{ input: [] }, "input"],
    [{ run: undefined }, "run"],
    [{ run: "code" }, "run"],
    [{ runsAs: 5 }, "runsAs"],
    [{ runsAs: "csat.robot" }, "runsAs"],
    [{ rounds: { net: { digits: 2 } } }, "rounds.net.rule"],
    [{ output: {} }, "output"],
    [{ writes: "ticket" }, "writes"],
    [{ calls: ["ticket.close"] }, "calls"],
    [{ emits: ["ticket.closed"] }, "emits"],
  ] as const) {
    assert.deepEqual(wrong(ofApp(job(more))), invalid(`${place}: ${entry}`), JSON.stringify(more));
  }
  for (const definition of [undefined, null, 5, "ticket.confirm", [], run]) {
    assert.deepEqual(wrong(ofApp(definition)), invalid("jobs[0]"));
  }
  // `job({ ... })`, as somebody writes who knows other frameworks.
  const whole = jobOf({ name: "ticket.confirm", ...least } as never, undefined as never);
  assert.deepEqual(wrong(ofApp(whole)), invalid("jobs[0]: name"));
  const trap = new Proxy({}, { getPrototypeOf: () => assert.fail("The code of the author ran.") });
  assert.deepEqual(wrong(ofApp(trap)), invalid("jobs[0]"));
});

test("a name has a collection and a word, and that of a plugin its key before them", () => {
  const names = [
    "confirm",
    "ticket.",
    ".confirm",
    "Ticket.confirm",
    "ticket.Confirm",
    "ticket.con firm",
    "a.b.c",
    "ticket-x.go",
  ];
  for (const name of [...names, "", `ticket.${"a".repeat(41)}`, `${"a".repeat(41)}.go`, "ticket.confirm\n"]) {
    assert.deepEqual(wrong(ofApp(job({}, name))), invalid("jobs[0]: name"), name);
  }
  for (const name of ["ticket.confirm", "other.answer.send", "csat.send", "csat", "csat.answer.send.now"]) {
    const found = [["job.invalid_definition", "csat (@acme/csat): jobs[0]: name"]];
    assert.deepEqual(wrong(ofPlugin(job({}, name))), found, name);
  }
});

test("two jobs of one name are one problem that names both", () => {
  const place = "app: ticket.confirm: name";
  assert.deepEqual(wrong(ofApp(job(), job({}, "ticket.remind"), job())), [["job.duplicate_name", place, place]]);
  // An action of the same name is another thing.
  const action = defineAction("ticket.confirm", {
    ...least,
    summary: "x",
    output: {},
    risk: "low",
    run: async () => ({}),
  });
  assert.equal(action.name, job().name);
  assert.deepEqual(wrong(ofApp(job())), []);
});

test("the input is that of an action, but without a target and without a version", () => {
  for (const [input, field] of [
    [{ ticket: target("ticket") }, "ticket"],
    [{ version: string() }, "version"],
    [{ expectedEditVersion: string() }, "expectedEditVersion"],
    [{ who: id("nobody") }, "who.collection"],
    [{ note: string({ max: 0 }) }, "note.max"],
    [{ ticket: id("ticket", { asRole: true }) }, "ticket.asRole"],
    [{ __proto__x: text() }, '["__proto__x"]'],
  ] as const) {
    const path = field.startsWith("[") ? `input${field}` : `input.${field}`;
    assert.deepEqual(wrong(ofApp(job({ input }))), invalid(`ticket.confirm: ${path}`), field);
  }
  assert.deepEqual(wrong(ofApp(job({ runsAs: "robot", input: { ticket: id("ticket", { asRole: true }) } }))), []);
});

test("tries from 1 to 10 or a time up to 7 days, and not both", () => {
  for (const tries of [0, 11, 1.5, -1, "3", null, Number.NaN]) {
    assert.deepEqual(wrong(ofApp(job({ tries }))), invalid("ticket.confirm: tries"), String(tries));
  }
  for (const tryFor of [
    60,
    "0 hours",
    "1 hours",
    "2 hour",
    "02 hours",
    "1.5 hours",
    "8 days",
    "2 weeks",
    " 1 day",
    "",
  ]) {
    assert.deepEqual(wrong(ofApp(job({ tryFor }))), invalid("ticket.confirm: tryFor"), String(tryFor));
  }
  assert.deepEqual(wrong(ofApp(job({ tries: 3, tryFor: "1 minute" }))), invalid("ticket.confirm: tryFor"));
});

test("(S) upTo is a whole number up to 10,000,000 in the definition, and stands nowhere else", () => {
  for (const upTo of [0, 10_000_001, 1.5, -1, "3", null]) {
    assert.deepEqual(wrong(ofApp(job({ upTo }))), invalid("ticket.confirm: upTo"), String(upTo));
  }
  const made = makeJobs(model, [ofApp(job({ upTo: 10_000_000 }), job({}, "ticket.remind"))]);
  assert.ok(made.ok);
  assert.deepEqual(
    [...made.jobs.values()].map((one) => one.upTo),
    [10_000_000, undefined],
  );
});

test("(S) a secret in a definition is in no problem, and what is wrong is still said", () => {
  const secret = "s3cret-value";
  const made = makeJobs(model, [ofApp(job({ [secret]: 1 }), job({ tries: secret }, "ticket.remind"))], (text) =>
    text.includes(secret),
  );
  assert.ok(!made.ok);
  assert.doesNotMatch(JSON.stringify(made.problems), /s3cret/);
  assert.deepEqual(
    made.problems.map(({ where }) => where),
    [["app: jobs[0]"], ["app: jobs[1]"]],
  );
});
