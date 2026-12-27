// Stands in the place of the company that sends the mail of the app. It writes down each letter before it answers.
import { createServer, type Server } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import type { ListFile } from "./list-file.ts";
import type { LetterEntry } from "./lists.ts";

export interface ReceiverOptions {
  readonly port: number;
  readonly list: ListFile<LetterEntry>;
  /** By its address. Also of one that is dead by now. */
  readonly serverAt: (address: string) => string;
  /** The invoice in the text of a letter. */
  readonly invoiceIn: (text: string) => string;
  /** How long the answer to the next letter takes. */
  readonly delayMs: () => number;
  /** How many letters of this server have no answer yet. */
  readonly onOpen: (server: string, open: number) => void;
}

export function startReceiver({ port, list, serverAt, invoiceIn, delayMs, onOpen }: ReceiverOptions): Server {
  const open = new Map<string, number>();
  const change = (server: string, by: 1 | -1) => {
    const now = (open.get(server) ?? 0) + by;
    open.set(server, now);
    onOpen(server, now);
  };
  return createServer(async (asked, answer) => {
    let text = "";
    try {
      for await (const piece of asked.setEncoding("utf8")) {
        text += piece;
      }
    } catch {
      return; // The server died before the letter was here.
    }
    const server = serverAt(asked.socket.remoteAddress ?? "");
    const job = String(asked.headers["idempotency-key"]);
    list.add({ at: Date.now(), server, job, invoice: invoiceIn(JSON.parse(text).text) });
    change(server, 1);
    await pause(delayMs());
    change(server, -1);
    answer.writeHead(204).end();
  }).listen(port);
}
