// The help desk of the guides, with made-up people and with records in memory. For trying and for tests only.
import { makeRunner, type RunnerOptions } from "@unpublished/actions";
import type { Asker, Page } from "@unpublished/contracts";
import type { Asking } from "@unpublished/data";
import { inWords } from "@unpublished/kernel";
import { describedOf, type PreparedApp, prepareApp } from "@unpublished/runtime";
import { findIn } from "./find.ts";
import { storeInMemory } from "./store.ts";

export const mia = "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e10";
export const toms = "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20";
export const workspaceId = "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e00";

/** Whoever sends the word as a token is this person. */
const people = [
  { token: "ana", member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e01", roles: ["agent", "phone"] },
  { token: "tom", member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e02", roles: ["customer"] },
];
export const personOf = (token: string | undefined) => people.find((person) => person.token === token);

export interface Kept {
  readonly collection: string;
  readonly id: string;
  readonly [field: string]: unknown;
}

/** Where the records are, in place of the memory. */
export interface Store {
  readonly data: RunnerOptions["data"];
  readonly find: (question: unknown, asking: Asking) => Promise<Page>;
}
/** It gets the app, because the tables of a database come from its model. */
export type OpenStore = (
  app: Pick<PreparedApp, "model" | "actions" | "ruleOf" | "pastOf" | "everywhere" | "uses" | "wholly">,
) => Promise<Store>;

/** With `openStore`, `kept` counts for nothing. */
export async function openHelpDesk(folder: string, openStore?: OpenStore) {
  // Its records are in memory, so it needs neither the address of a database nor migrations.
  const prepared = await prepareApp(folder, {}, { outside: false });
  if (!prepared.ok) {
    throw new Error(prepared.problems.map(inWords).join(""));
  }
  const { app, model, actions, run, hooks, ruleOf, pastOf, everywhere, uses, wholly, hasRight } = prepared.value;
  const kept: Kept[] = [
    { collection: "customer", id: mia, name: "Mia", email: "mia@example.com" },
    // Tom may open none himself, so one of his is there from the start.
    {
      ...{ collection: "ticket", id: toms, version: 1, createdBy: personOf("tom")?.member },
      ...{ subject: "The light is broken", priority: "high", requester: mia, status: "open" },
    },
  ];
  const store = await openStore?.({ model, actions, ruleOf, pastOf, everywhere, uses, wholly });
  const made = makeRunner({
    ...{
      actions,
      model,
      run,
      hooks,
      access: { ruleOf, everywhere, hasRight },
      data: store?.data ?? storeInMemory({ model, ruleOf }, kept),
    },
    plugins: app.plugins.map(({ key }) => key),
    principalsOf: async (_at, asker) =>
      people
        .filter((person) => "member" in asker && person.member === asker.member)
        .map(({ member, roles }) => ({ kind: "member", member, roles })),
    contextOf: () => ({}) as never,
    report: ({ error }) => console.error(error),
  });
  if (!made.ok) {
    throw new Error("A hook of the help desk is wrong.");
  }
  /** Whoever asks is one of the people above. */
  const find = async (asker: Asker, question: unknown): Promise<Page> => {
    const person = people.find(({ member }) => "member" in asker && member === asker.member);
    if (person === undefined) {
      throw new Error("Nobody of the help desk asks.");
    }
    const { member, roles } = person;
    const reader = { kind: "member", member, roles } as const;
    return store === undefined
      ? findIn({ model, ruleOf, everywhere, kept, reader }, question)
      : store.find(question, { asker, bearers: [reader], now: new Date().toISOString(), zone: "UTC" });
  };
  const described = { ...describedOf(model, actions), settings: { off: [] } };
  return { actions, described, find, runner: made.runner, kept };
}
