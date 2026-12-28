// Who may send when, and what happens at the end (RFC 51, rules 4, 13, 14 and 15).
import { deliver, type Letter, type MailAccount } from "./deliver.ts";
import type { Sent } from "./reasons.ts";
import { type MailText, wordsOf } from "./texts.ts";

export interface MailOptions {
  /** `show`: nothing is sent, and `show` gets each mail. */
  readonly account: MailAccount | "show";
  readonly name: string;
  /** The page that takes a link, up to and with the `#`. `undefined`: the mail has only the code. */
  readonly page?: string;
  readonly show: (text: string) => void;
}

export interface Mail {
  /** Tries once. Never rejects. */
  send(text: MailText): Promise<Sent>;
  /** Takes no more mails, and waits for those that it has. When `signal` aborts, the rest is given up. */
  close(signal: AbortSignal): Promise<void>;
}

const mostOnTheirWay = 10;
const mostWaiting = 1000;

export function openMail(options: MailOptions): Mail {
  return openMailWithin(options, 30_000);
}

/** `patience`: the milliseconds that a mail has from its turn on. */
export function openMailWithin({ account, name, page, show }: MailOptions, patience: number): Mail {
  const line = openLine();
  const stop = new AbortController();
  const open = new Set<Promise<Sent>>();
  let closed = false;

  const sendInTurn = async (to: MailAccount, letter: Letter): Promise<Sent> => {
    await line.enter();
    try {
      if (stop.signal.aborted) {
        return { ok: false, reason: "stopped" };
      }
      const sent = await deliver(to, letter, AbortSignal.any([stop.signal, AbortSignal.timeout(patience)]));
      return !sent.ok && stop.signal.aborted ? { ok: false, reason: "stopped" } : sent;
    } finally {
      line.leave();
    }
  };

  return {
    async send(text) {
      const letter = { ...wordsOf(text, name, page), to: text.to, name };
      if (account === "show") {
        return shown(show, letter);
      }
      if (closed) {
        return { ok: false, reason: "stopped" };
      }
      if (line.isFull()) {
        return { ok: false, reason: "too_many" };
      }
      const sent = sendInTurn(account, letter);
      open.add(sent);
      return sent.finally(() => open.delete(sent));
    },
    async close(signal) {
      closed = true;
      const giveUp = () => stop.abort();
      signal.addEventListener("abort", giveUp, { once: true });
      if (signal.aborted) {
        giveUp();
      }
      await Promise.all(open);
      signal.removeEventListener("abort", giveUp);
    },
  };
}

function shown(show: MailOptions["show"], { to, subject, text }: Letter): Sent {
  try {
    show(`To: ${to}\nSubject: ${subject}\n\n${text}`);
    return { ok: true };
  } catch {
    return { ok: false, reason: "not_reached" };
  }
}

// Who leaves gives the place to the one that waits longest.
function openLine() {
  const waiting: (() => void)[] = [];
  let inside = 0;
  return {
    isFull: () => inside >= mostOnTheirWay && waiting.length >= mostWaiting,
    async enter(): Promise<void> {
      if (inside < mostOnTheirWay) {
        inside += 1;
        return;
      }
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    },
    leave(): void {
      const next = waiting.shift();
      if (next) {
        next();
      } else {
        inside -= 1;
      }
    },
  };
}
