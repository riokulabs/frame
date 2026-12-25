import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, defineAction, type ServiceDefinition, service, serviceKind } from "@unpublished/contracts";
import { appOf, codeOf } from "../support/runner.ts";

const servicesOf = (...services: ServiceDefinition[]) =>
  serviceKind.prepare(
    services.map((definition) => ({ kind: "service", name: definition.name, owner: "app", file: "a.ts", definition })),
    undefined,
  );
const actionOf = (run: (ctx: ActionContext) => Promise<unknown>) =>
  defineAction("note.odd", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"] },
    run: run as never,
  });

test("each try of an action has a service of its own, which writes in its transaction", async () => {
  const seen: number[] = [];
  const notes = service("notes", ({ data }) => {
    let count = 0;
    return {
      async add(title: string) {
        count += 1;
        await data.note.create({ title: `${title} ${count}` });
        seen.push(count);
      },
    };
  });
  const code = async ({ use }: ActionContext) => {
    await use(notes).add("a");
    await use(notes).add("b");
    return {};
  };
  const app = appOf({ definitions: [actionOf(code)], collisions: 1, more: { services: servicesOf(notes) } });
  await app.run("note.odd", {});
  assert.deepEqual(seen, [1, 2, 1, 2]);
  const titles = app.data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
  assert.deepEqual(titles, ["a 1", "b 2"]);
});

test("a service that a before hook uses cannot write, and what its action does not name it cannot write either", async () => {
  const notes = service("notes", ({ data }) => ({
    add: () => data.note.create({ title: "a" }),
    task: () => data.task.create({ title: "a" }),
  }));
  const services = servicesOf(notes);
  const hook = { id: "app.guard", on: "note.odd", at: "before", run: (ctx: ActionContext) => ctx.use(notes).add() };
  const quiet = [actionOf(async () => ({}))];
  const hooked = appOf({ definitions: quiet, more: { services, hooks: [{ owner: "app", hook }] } });
  assert.equal(codeOf(await hooked.run("note.odd", {})), "action.hook_failed");
  const tasks = [actionOf(async (ctx) => (await ctx.use(notes).task()) && {})];
  const app = appOf({ definitions: tasks, more: { services } });
  assert.equal(codeOf(await app.run("note.odd", {})), "action.undeclared");
  assert.deepEqual([hooked.data.saved, app.data.saved], [[], []]);
});
