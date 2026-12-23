// An action with hooks before it, and what comes of them.
import { type ActionContext, type BeforeCall, defineAction, id, money, string, target } from "@unpublished/contracts";
import { type AppOptions, appOf, codeOf } from "./runner.ts";

/** Loose, because the code of an app in JavaScript can do all of it. */
export type Code = (ctx: ActionContext, call: BeforeCall) => unknown;
export const hook = (name: string, run: Code, more: object = {}) => ({
  owner: name.split(".", 1).join(),
  hook: { id: name, on: "note.add", at: "before", run, ...more },
});
export const idOf = (index: number) => `0197f0c2-0000-7000-8000-${String(index).padStart(12, "0")}`;
export const [open, hidden, other] = [idOf(1), idOf(2), idOf(3)];
export const there = [open, hidden, other].map((note) => ({
  collection: "note",
  id: note,
  title: `title of ${note.at(-1)}`,
}));
/** `hidden` is there for nobody but a plugin. */
export const shows: NonNullable<AppOptions["shows"]> = ([one], { id: note }) =>
  note !== hidden || one?.kind === "system";

export const ran: unknown[] = [];
export const add = defineAction("note.add", {
  ...{ summary: "Test", output: {}, risk: "low", writes: ["note"] },
  input: { on: target("note"), title: string(), from: id("note"), also: id("note"), cost: money() },
  async run(ctx, input) {
    ran.push(input);
    await ctx.data("note").create({ title: input.title ?? "none" });
    return {};
  },
});
export const sent = { on: open, title: "a" };

/** What Ana hears, what was saved, and what the report has. */
export async function outcomeOf(hooks: ReturnType<typeof hook>[], options: AppOptions = {}, input: unknown = sent) {
  ran.length = 0;
  const { more, ...others } = options;
  const app = appOf({ definitions: [add], there, shows, ...others, more: { hooks, plugins: ["csat"], ...more } });
  const answer = await app.run("note.add", input);
  const reports = app.reports.map(({ hook: of, error }) => [of, error instanceof Error ? error.message : error]);
  return { app, answer, code: codeOf(answer), titles: titlesOf(app), reports };
}
const titlesOf = ({ data }: ReturnType<typeof appOf>) =>
  data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
export const failedIn = (answer: object, name: string) => ({
  ...{ ok: false, code: "action.hook_failed", action: "note.add", hook: name },
  message: "A hook of this action failed, so nothing was saved. Tell the operator the number.",
  request: "request" in answer ? answer.request : "none",
});
