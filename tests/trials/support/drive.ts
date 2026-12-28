// Runs in a container beside the servers: the sender, the company that takes the letters, and the load. The program that kills tells
// it on its input which server is where, and hears on its output what it has to know. Each line is JSON.
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { Distributor } from "./distributor.ts";
import { ListFile } from "./list-file.ts";
import { listFiles } from "./lists.ts";
import { Load, randomFrom } from "./people.ts";
import { startReceiver } from "./receiver.ts";
import { Sender } from "./sender.ts";

export type Order =
  | { readonly do: "move"; readonly server: string; readonly address: string }
  | { readonly do: "prepare" }
  | { readonly do: "run"; readonly seconds: number }
  /** Soon this server is killed. */
  | { readonly do: "aim"; readonly server: string }
  /** Soon the database is killed, so all servers get many changes. */
  | { readonly do: "press" }
  | { readonly do: "gone" }
  /** From now on nothing can be saved, or it can again. */
  | { readonly do: "break" | "mend" }
  | { readonly do: "end" };
export type Said =
  | { readonly said: "ready"; readonly at: number; readonly server: string }
  | { readonly said: "prepared" | "sent all" }
  | { readonly said: "aimed"; readonly server: string }
  | { readonly said: "letters"; readonly server: string; readonly open: number };

/** What the program needs from outside. */
export const names = {
  folder: "TRIAL_FOLDER",
  token: "TRIAL_TOKEN",
  secret: "STRIPE_SECRET",
  seed: "TRIAL_SEED",
  port: "TRIAL_PORT",
  host: "TRIAL_HOST",
  forgetsKeys: "TRIAL_FORGETS_KEYS",
} as const;
export const receiverPort = 8025;

const billsForKill = 30;
const paymentsForKill = 8;
/** The moment between saving and answering is short, so many have to be on their way when the server dies. */
const changesAtOnce = 20;
/** So long a letter has no answer, if its server is to die with it. */
const slowLetterMs = 4000;
/** The jobs of the bills begin 5 seconds after they were asked for. */
const billDelayMs = 5000;

function start(): void {
  const variable = (name: keyof typeof names) => process.env[names[name]] ?? "";
  const say = (what: Said) => process.stdout.write(`${JSON.stringify(what)}\n`);
  const folder = variable("folder");
  const servers = new Map<string, string>();
  let isSlow = false;
  /** The kill that comes next. */
  let aimedAt = { isGone: false };

  const distributor = new Distributor(Number(variable("port")), (server) =>
    say({ said: "ready", at: Date.now(), server }),
  );
  const sender = new Sender({
    ...{ distributor, port: Number(variable("port")), host: variable("host"), token: variable("token") },
    list: new ListFile(folder, listFiles.requests),
    forgetsKeys: variable("forgetsKeys") === "yes",
  });
  const random = randomFrom(Number(variable("seed")));
  const load = new Load({ sender, random, paymentSecret: variable("secret") });
  const receiver = startReceiver({
    port: receiverPort,
    list: new ListFile(folder, listFiles.letters),
    serverAt: (address) => servers.get(address.replace("::ffff:", "")) ?? address,
    invoiceIn: (text) => load.invoiceIn(text),
    delayMs: () => (isSlow ? slowLetterMs : 0),
    onOpen: (server, open) => say({ said: "letters", server, open }),
  });

  const orders: { readonly [Name in Order["do"]]: (order: Extract<Order, { do: Name }>) => Promise<void> } = {
    move: async ({ server, address }) => {
      servers.set(address, server);
      distributor.move(server, address);
    },
    prepare: async () => {
      await load.prepare();
      say({ said: "prepared" });
    },
    run: async ({ seconds }) => {
      await load.run(seconds);
      while (sender.open > 0) {
        await pause(100);
      }
      say({ said: "sent all" });
    },
    aim: async ({ server }) => {
      load.startMany("invoice.billLater", billsForKill);
      await pause(billDelayMs - 1000);
      isSlow = true;
      load.startMany("invoice.pay", paymentsForKill);
      const aim = { isGone: false };
      aimedAt = aim;
      const pressing = load.press(server, changesAtOnce, () => aim.isGone);
      await pause(1000);
      say({ said: "aimed", server });
      await pressing;
    },
    press: async () => {
      const aim = { isGone: false };
      aimedAt = aim;
      const all = [...new Set(servers.values())];
      await Promise.all(all.map((server) => load.press(server, changesAtOnce, () => aim.isGone)));
    },
    break: async () => sender.waitWhile(true),
    mend: async () => sender.waitWhile(false),
    gone: async () => {
      aimedAt.isGone = true;
      isSlow = false;
    },
    end: async () => {
      receiver.close();
      process.exit(0);
    },
  };
  createInterface({ input: process.stdin }).on("line", (line) => {
    const order: Order = JSON.parse(line);
    (orders[order.do] as (order: Order) => Promise<void>)(order);
  });
}

if (import.meta.main) {
  start();
}
