// Signs somebody up and in, and writes down each try to reach another computer or to start a program. It is run with the
// permissions of Node.js, which allow neither.
import { createHook } from "node:async_hooks";
import process from "node:process";

const tried: string[] = [];
const watched = /^(?:TCP|UDP|PIPE|PROCESS|TLS|HTTPCLIENT|GETADDRINFO|QUERY)/;
createHook({ init: (_id, type) => void (watched.test(type) && tried.push(type)) }).enable();
const closed = (name: string) => async () => {
  tried.push(name);
  throw new Error("closed");
};
globalThis.fetch = closed("fetch");

const { provider } = await import("../support/provider.ts");
const { ctx, memoryStore } = await import("../support/memory-store.ts");
const { store } = memoryStore();
const call = { store, address: "ana@example.com", password: "correct horse battery" };
const answers = [
  await provider.signUp(ctx, call),
  await provider.signUp(ctx, call),
  await provider.signIn(ctx, call),
  await provider.signIn(ctx, { ...call, password: "not the right password" }),
  await provider
    .signUp(ctx, { ...call, address: "ben@example.com", store: { ...store, makeUser: closed("makeUser") } })
    .catch(({ message }) => message),
];
// What the library does without being waited for needs its time as well.
await new Promise((resolve) => setTimeout(resolve, 100));
const seen = [...tried]; // Writing the answer opens a pipe.
process.stdout.write(JSON.stringify({ answers: answers.map((one) => (one?.length === 32 ? "secret" : one)), seen }));
