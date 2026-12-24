// Which background jobs an action may enqueue.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { defineAction } from "@unpublished/contracts";
import { collection, model as helpdesk, modelOf } from "../fixtures/helpdesk-model.ts";

const least = { summary: "Finishes it", input: {}, output: {}, risk: "low", run: async () => ({}) } as const;
const jobs = new Map([
  ["ticket.confirm", "app"],
  ["ticket.remind", "app"],
  ["csat.answer.send", "csat"],
  ["sla.clock.ring", "sla"],
]);
const ofApp = (later: unknown) => ({
  owner: "app",
  definitions: [defineAction("ticket.finish", { ...least, later } as never)],
});
const answer = collection("csat.answer", [], { owner: "csat", id: "col_answer" });
const model = modelOf([...helpdesk.collections, answer]);
const ofPlugin = (later: unknown) => ({
  owner: "csat",
  package: "@acme/csat",
  definitions: [defineAction("csat.answer.finish", { ...least, later } as never)],
});
const made = (author: ReturnType<typeof ofApp>, known = jobs) => makeCatalog(model, [author], () => false, known);
const problemsOf = (...given: Parameters<typeof made>) => {
  const outcome = made(...given);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);
};

test("the catalog has the jobs that an action may enqueue, each once, and nothing without one", () => {
  const laterOf = (later: unknown) => {
    const outcome = made(ofApp(later));
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const entry = outcome.actions.catalog.find(({ name }) => name === "ticket.finish") ?? assert.fail();
    return "later" in entry ? entry.later : "absent";
  };
  assert.deepEqual(laterOf(["ticket.remind", "ticket.confirm", "ticket.remind"]), ["ticket.confirm", "ticket.remind"]);
  assert.deepEqual([laterOf(undefined), laterOf([])], ["absent", "absent"]);
  assert.deepEqual(problemsOf(ofPlugin(["csat.answer.send"])), []);
});

test("a job that does not exist is refused", () => {
  const place = "app: ticket.finish: later[1]";
  assert.deepEqual(problemsOf(ofApp(["ticket.confirm", "ticket.confrim"])), [["job.unknown", place]]);
  // The name of an action is none of a job.
  assert.deepEqual(problemsOf(ofApp(["ticket.confirm", "ticket.create"])), [["job.unknown", place]]);
  assert.deepEqual(problemsOf(ofApp(["ticket.confirm"]), new Map()), [["job.unknown", "app: ticket.finish: later[0]"]]);
});

test("(S) nobody enqueues a job of somebody else", () => {
  for (const [author, name, place] of [
    [ofPlugin, "ticket.confirm", "csat (@acme/csat): csat.answer.finish: later[0]"],
    [ofPlugin, "sla.clock.ring", "csat (@acme/csat): csat.answer.finish: later[0]"],
    [ofApp, "csat.answer.send", "app: ticket.finish: later[0]"],
  ] as const) {
    assert.deepEqual(problemsOf(author([name])), [["action.write_not_allowed", place]], name);
  }
});

test("`later` is a list of names, and the message says which jobs there are", () => {
  for (const later of ["ticket.confirm", {}, 5]) {
    assert.deepEqual(problemsOf(ofApp(later)), [["action.invalid_definition", "app: ticket.finish: later"]]);
  }
  assert.deepEqual(problemsOf(ofApp([5])), [["action.invalid_definition", "app: ticket.finish: later[0]"]]);
  const outcome = made(ofApp(["ticket.confrim"]));
  assert.ok(!outcome.ok);
  assert.deepEqual(outcome.problems[0], {
    code: "job.unknown",
    actions: ["ticket.finish"],
    where: ["app: ticket.finish: later[0]"],
    message: "ticket.finish says that it enqueues ticket.confrim, and no job has this name.",
    fix: "write one of these: ticket.confirm, ticket.remind.",
  });
});
