import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, defineAction, type ServiceDefinition, service, serviceKind } from "@unpublished/contracts";
import { hook, open, outcomeOf, sent } from "../support/before-hooks.ts";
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

test("a service that a before hook uses reads what the hook may read, and cannot write", async () => {
  const titles = service("titles", ({ data }) => ({
    async of(note: string) {
      return (await data.note.get(note)).title;
    },
    change: (note: string) => data.note.update(note, { title: "changed" }),
  }));
  const more = { services: servicesOf(titles) };
  const reads = hook("app.a", async ({ use }) => ({ input: { ...sent, title: await use(titles).of(open) } }));
  assert.deepEqual((await outcomeOf([reads], { more })).titles, ["title of 1"]);
  const writes = hook("app.a", async ({ use }) => void (await use(titles).change(open)));
  const { code, reports } = await outcomeOf([writes], { more });
  const text = "app.a is a before hook, which only reads. It cannot use ctx.data.note.update.";
  assert.deepEqual([code, reports], ["action.hook_failed", [["app.a", text]]]);
});

test("a service cannot write what the action that uses it does not name", async () => {
  const tasks = service("tasks", ({ data }) => ({ add: () => data.task.create({ title: "a" }) }));
  const code = async (ctx: ActionContext) => (await ctx.use(tasks).add()) && {};
  const app = appOf({ definitions: [actionOf(code)], more: { services: servicesOf(tasks) } });
  assert.equal(codeOf(await app.run("note.odd", {})), "action.undeclared");
  assert.deepEqual(app.data.saved, []);
});

test("(S) an action and a hook ask for services in the name of whoever brought them", async () => {
  const titles = service("titles", () => ({ one: () => "a" }));
  const services = servicesOf(titles);
  const asked: string[] = [];
  const heard = {
    ...services,
    of(owner: string) {
      asked.push(owner);
      return services.of("app");
    },
  };
  const reads = hook("kite.a", async ({ use }) => ({ input: { ...sent, title: use(titles).one() } }));
  assert.deepEqual((await outcomeOf([reads], { more: { services: heard } })).titles, ["a"]);
  assert.deepEqual([...new Set(asked)].toSorted(), ["app", "kite"]);
});

test("(S) an action that forgets to wait for its can saves nothing", async () => {
  const code = async ({ can, data }: ActionContext) => {
    if (!can("note.read", "title")) {
      return {};
    }
    await data.note.create({ title: "forgotten" });
    return {};
  };
  const app = appOf({ definitions: [actionOf(code)] });
  assert.equal(codeOf(await app.run("note.odd", {})), "action.failed");
  assert.deepEqual(app.data.saved, []);
});
