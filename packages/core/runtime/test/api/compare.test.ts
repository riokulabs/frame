// Which change would break a program that is in use (RFC 37 rules 36 and 37).
import assert from "node:assert/strict";
import { test } from "node:test";
import { breaksOf, type Contract } from "../../src/api/api.ts";
import {
  accepted,
  always,
  close,
  hidden,
  messages,
  survey,
  ticket,
  withAction,
  withField,
  withInput,
  withOutput,
  without,
  withStates,
  withTicket,
} from "../support/contracts-example.ts";

test("S-043.5, RFC 37 rule 36: each change of an action or an offer that breaks somebody is named, alone", () => {
  const act = '"ticket.close"';
  const input = `${act} has changed: the input`;
  const cases: [found: Contract, message: string][] = [
    [{ ...accepted, offers: { ...accepted.offers, mcp: [] } }, `mcp no longer offers ${act}.`],
    [{ ...accepted, offers: { rest: accepted.offers["rest"] ?? [] } }, `mcp no longer offers ${act}.`],
    [withAction({ target: "ticket" }), `${act} has another field for its target, so it is called in another way.`],
    [withAction({ takesVersion: false }), `${act} no longer takes a version.`],
    [withAction({ input: without(close.input, "reason") }), `${act} no longer has the input "reason".`],
    [withInput("extra", { required: true }), `${act} now needs the input "extra".`],
    [withInput("reason", { type: "text" }), `${input} "reason" has another type.`],
    [withInput("customer", { settings: { collection: "person" } }), `${input} "customer" has another type.`],
    [
      withInput("customer", { settings: { collection: "customer", many: true } }),
      `${input} "customer" has another type.`,
    ],
    [withInput("reason", { settings: { max: 199 } }), `${input} "reason" has a narrower limit.`],
    [withInput("size", { settings: { min: 2, max: 5 } }), `${input} "size" has a narrower limit.`],
    [withInput("price", { settings: { precision: 5, scale: 2 } }), `${input} "price" has a narrower limit.`],
    [withInput("price", { settings: { precision: 6, scale: 1 } }), `${input} "price" has a narrower limit.`],
    // One digit less in front of the point.
    [withInput("price", { settings: { precision: 6, scale: 3 } }), `${input} "price" has a narrower limit.`],
    [withInput("photo", { settings: { kinds: ["png", "pdf"], maxSize: 9 } }), `${input} "photo" has a narrower limit.`],
    [withInput("photo", { settings: { kinds: ["png"], maxSize: 10 } }), `${input} "photo" no longer takes "pdf".`],
    [withInput("priority", { settings: { options: ["low"] } }), `${input} "priority" no longer takes "high".`],
    [withInput("reason", { nullable: false }), `${input} "reason" no longer takes null.`],
    [withInput("reason", { notEmpty: true }), `${input} "reason" no longer takes an empty value.`],
    [withInput("reason", { required: true }), `${input} "reason" is now required.`],
    [withAction({ output: without(close.output, "note") }), `${act} no longer has the output "note".`],
    [withOutput("note", { type: "string" }), `${act} has changed: the output "note" has another type.`],
    [
      withOutput("priority", { settings: { options: ["low", "high", "urgent"] } }),
      `${act} has changed: the output "priority" can now be "urgent".`,
    ],
    [
      withOutput("status", withStates("open", "waiting", "closed")),
      `${act} has changed: the output "status" can now be "waiting".`,
    ],
    [
      withOutput("priority", { required: false }),
      `${act} has changed: the output "priority" was always there, and can now be empty.`,
    ],
  ];
  for (const [found, message] of cases) {
    assert.deepEqual(messages(found), [message]);
  }
  const older = withAction({ takesVersion: false });
  assert.deepEqual(messages(accepted, older), [`${act} now takes a version.`]);
});

test("S-043.5, RFC 37 rule 36: each change of a record that breaks somebody is named, alone", () => {
  const record = '"ticket"';
  const cases: [found: Contract, message: string][] = [
    [withTicket({ plural: "cases" }), `${record} has another plural, so its address is another one.`],
    [withTicket({ fields: without(ticket.fields, "csat.score") }), `${record} no longer has the field "csat.score".`],
    [withField("subject", { type: "text" }), `${record} has changed: the field "subject" has another type.`],
    [
      withField("priority", { settings: { options: ["low", "high", "urgent"] } }),
      `${record} has changed: the field "priority" can now be "urgent".`,
    ],
    [
      withField("status", withStates("open", "waiting", "closed")),
      `${record} has changed: the field "status" can now be "waiting".`,
    ],
    [
      withField("subject", { nullable: true }),
      `${record} has changed: the field "subject" was always there, and can now be empty.`,
    ],
    [
      withField("subject", { compares: ["eq"] }),
      `${record} has changed: the field "subject" can no longer be compared with "isEmpty".`,
    ],
    [withField("subject", { sorts: false }), `${record} has changed: the field "subject" has no order any more.`],
    [
      withField("subject", { personal: true }),
      `${record} has changed: the field "subject" is now personal, so it cannot stand in a filter.`,
    ],
  ];
  for (const [found, message] of cases) {
    assert.deepEqual(messages(found), [message]);
  }
});

test("S-043.5, RFC 37 rule 37: everything else passes", () => {
  const passing: [what: string, found: Contract][] = [
    ["nothing changed", accepted],
    [
      "a new action and a new offer",
      { ...accepted, offers: { ...accepted.offers, mcp: ["ticket.close", "ticket.archive"] } },
    ],
    ["a new edge", { ...accepted, offers: { ...accepted.offers, graphql: ["ticket.close"] } }],
    ["another text", withAction({ summary: "Close it" })],
    ["another role and other rights", withAction({ runsAs: "closer", permissions: ["ticket.close", "ticket.update"] })],
    ["a new input that nobody needs", withInput("extra", {})],
    ["a wider limit", withInput("reason", { settings: { max: 201 } })],
    ["no limit any more", withInput("size", { settings: {} })],
    ["more digits on both sides", withInput("price", { settings: { precision: 8, scale: 3 } })],
    ["a new option of an input", withInput("priority", { settings: { options: ["high", "low", "urgent"] } })],
    ["another default", withInput("reason", { settings: { max: 200, default: "done" } })],
    ["a new output", withOutput("extra", {})],
    ["an output that is now always there", withOutput("note", always)],
    ["a state that is gone", withField("status", withStates("open"))],
    ["states in another order", withOutput("status", withStates("closed", "open"))],
    ["an option that an output no longer has", withOutput("priority", { settings: { options: ["low"] } })],
    ["a larger value in a record", withField("subject", { settings: { max: 500 } })],
    ["a new field", withField("extra", {})],
    ["a new comparison and an order", withField("fee", { compares: ["isEmpty", "eq", "gt"], sorts: true })],
    ["a money that is now personal, which no filter could name", withField("fee", { personal: true })],
    ["what no edge offers", { ...accepted, actions: [close, { ...hidden, input: {} }, survey], collections: [ticket] }],
  ];
  for (const [what, found] of passing) {
    assert.deepEqual(messages(found), [], what);
  }
});

test("S-043.5: a break names the plugin that it comes from, and all of them come at once", () => {
  const found: Contract = {
    ...accepted,
    actions: [{ ...close, takesVersion: false }, hidden, { ...survey, input: without(survey.input, "size") }],
    offers: { ...accepted.offers, rest: ["ticket.close", "csat.survey.send"] },
  };
  assert.deepEqual(breaksOf(accepted, found), [
    { owner: "app", message: 'rest no longer offers "ticket.read".' },
    { owner: "csat", message: '"csat.survey.send" no longer has the input "size".' },
    { owner: "app", message: '"ticket.close" no longer takes a version.' },
  ]);
});

test("RFC 37 rule 36: a limit where there was none breaks an input, and what an output can no longer be passes", () => {
  const input = '"ticket.close" has changed: the input';
  const older = withInput("size", { settings: {} });
  assert.deepEqual(messages(accepted, older), [`${input} "size" has a narrower limit.`]);
  const fewer = { settings: { options: ["low"] } };
  assert.deepEqual(messages(withInput("priority", fewer)), [`${input} "priority" no longer takes "high".`]);
  assert.deepEqual(messages(withOutput("priority", fewer)), []);
});

test("RFC 37 rule 36: a field that becomes personal breaks only where it could stand in a filter", () => {
  const nobodySaid = withField("subject", { personal: true });
  assert.deepEqual(messages(accepted, nobodySaid), []);
  const [before, now] = [
    withField("subject", { compares: [] }),
    withField("subject", { compares: [], personal: true }),
  ];
  assert.deepEqual(messages(now, before), []);
});

test("RFC 37 rule 37: another risk and another owner say nothing", () => {
  assert.deepEqual(messages(withAction({ risk: "risky", owner: "csat" })), []);
});
