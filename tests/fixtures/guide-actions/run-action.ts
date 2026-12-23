import { makeRunner, type RunnerOptions } from "@unpublished/actions";
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}
const { app, model, actions, run, hooks, ruleOf, everywhere, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));

const ana = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e01", roles: ["phone"] };
const tom = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e02", roles: ["customer"] };

/** Stands in for the database. An action that fails leaves nothing in it. */
const saved: object[] = [];
const memory = {
  at: (workspaceId: string, work: (at: object) => unknown) => work({ workspaceId }),
  attempt: async (workspaceId: string, work: (attempt: object) => Promise<unknown>) => {
    const written: object[] = [];
    const create = async (values: object) => {
      written.push(values);
    };
    const part = () => ({ data: () => ({ create }), repeated: false });
    const begin = () => ({ part, changed: () => [], end: async () => undefined });
    const answer = await work({ at: { workspaceId }, begin });
    saved.push(...written);
    return answer;
  },
};
const made = makeRunner({
  actions,
  model,
  plugins: app.plugins.map(({ key }) => key),
  run,
  hooks,
  access: { ruleOf, everywhere },
  principalsOf: async (_at: object, { member }: { member: string }) =>
    [ana, tom].filter((person) => person.member === member).map((person) => ({ kind: "member", ...person })),
  contextOf: () => ({}),
  report: ({ error }: { error: unknown }) => console.log(`  Report: ${error instanceof Error ? error.message : error}`),
  data: memory,
} as unknown as RunnerOptions);

if (made.ok) {
  const mia = { name: "Mia", email: "Mia@Example.com" };
  for (const [who, { member }, input] of [
    ["Ana", ana, mia],
    ["Ana, without an address", ana, { name: "Mia" }],
    ["Tom", tom, mia],
  ] as const) {
    console.log(`${who}:`);
    const asker = { kind: "member", member } as const;
    const request = { workspaceId: "acme", asker, cause: "request", action: "customer.register", input } as const;
    const answer = await made.runner.runAction(request);
    console.log(answer.ok ? "  Done." : `  ${answer.code}: ${answer.message} ${answer.fields ?? ""}`.trimEnd());
  }
  console.log("Saved:", saved);
}
process.exit(0);
