// What TypeScript knows of something that is made once, and of its stand-in. The compiler reads this file; running it proves
// only that nothing here throws.
import { test } from "node:test";
import { singleton, type UseService } from "@unpublished/contracts";
import { fake } from "@unpublished/testing";

class Client {
  readonly #url: string;
  readonly indices = { create: async (name: string) => name.length + this.#url.length };
  constructor(url: string) {
    this.#url = url;
  }
  close(): void {}
}
const secrets = { url: "env:SEARCH_URL" } as const;
const search = singleton("search", {
  secrets,
  create: ({ url }) => new Client(url.reveal()),
  close: (client) => client.close(),
});
const later = singleton("later", {
  secrets,
  create: async ({ url }) => new Client(url.reveal()),
  close: (client) => client.close(),
});
// `close` can stand elsewhere, with a type of its own.
const close = (client: Client) => client.close();
const elsewhere = singleton("elsewhere", { secrets, create: ({ url }) => new Client(url.reveal()), close });
const plain = singleton("plain", { create: () => new Map<string, number>() });

export async function used(use: UseService) {
  const length: number = await use(search).indices.create("tickets");
  const same: number = await use(elsewhere).indices.create("tickets");
  const client = await use(later);
  const other: number = await client.indices.create("tickets");
  const number: number | undefined = use(plain).get("a");
  // @ts-expect-error: somebody forgot to wait.
  use(later).indices;
  return [length, same, other, number];
}

test("the client of a library keeps its type, and a stand-in needs only what the test uses", () => {
  // @ts-expect-error: nobody named this secret.
  singleton("wrong", { secrets, create: ({ key }) => ({ key }) });
  // @ts-expect-error: nothing came back.
  singleton("wrong", { create: () => {} });
  // @ts-expect-error: the secret itself must not stand in the code.
  singleton("wrong", { secrets: { url: "https://search.example.com" }, create: () => ({}) });
  const indices = { create: async () => 3 };
  fake(search, { indices });
  fake(later, Promise.resolve({ indices }));
  // @ts-expect-error: the real one gives a number.
  fake(search, { indices: { create: async () => "3" } });
  // @ts-expect-error: `use` gives a promise there, so the stand-in is one too.
  fake(later, { indices });
});
