// A small mail server that writes down every byte, and answers as the test says.
import { once } from "node:events";
import net, { type AddressInfo, type Socket } from "node:net";
import type { TestContext } from "node:test";
import tls from "node:tls";
import type { Certificate } from "./certificates.ts";

export interface Behaviour {
  readonly certificate?: Certificate;
  /** Encrypted from the beginning, as on port 465. */
  readonly direct?: boolean;
  readonly tls?: tls.TlsOptions;
  /** What the server says it can do. */
  readonly offers?: readonly string[];
  /** The answer to a command, by its first word, or to `greeting` or `mail`. `null`: silence. `"break"`: it hangs up. */
  readonly answers?: Readonly<Record<string, string | null>>;
  /** Called with each socket in place of a conversation. */
  readonly instead?: (socket: Socket) => void;
  readonly host?: string;
}

export interface MailServer {
  readonly port: number;
  /** Everything that arrived unencrypted, and everything that arrived encrypted. */
  readonly heard: { plain: string; encrypted: string };
  /** The mails that arrived whole. */
  readonly mails: string[];
  readonly connections: { all: number; open: number };
}

const usual: Record<string, string> = {
  ...{ greeting: "220 ready", AUTH: "235 welcome", MAIL: "250 yes", RCPT: "250 yes", DATA: "354 go on" },
  ...{ mail: "250 yes", STARTTLS: "220 go on", RSET: "250 yes", QUIT: "221 bye" },
};

export async function mailServer(t: TestContext, behaviour: Behaviour = {}): Promise<MailServer> {
  const heard = { plain: "", encrypted: "" };
  const mails: string[] = [];
  const connections = { all: 0, open: 0 };
  const sockets = new Set<Socket>();
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    connections.all += 1;
    connections.open += 1;
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => {
      connections.open -= 1;
      sockets.delete(socket);
    });
    if (behaviour.instead) {
      behaviour.instead(socket);
    } else {
      socket.once("end", () => socket.end());
      const begin = (way: Socket) => converse(way, behaviour, heard, mails);
      behaviour.direct ? encrypt(socket, behaviour, begin) : begin(socket);
    }
  });
  server.listen(0, behaviour.host ?? "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, heard, mails, connections };
}

/** Goes on over TLS. A server of Node.js does it, because it also says why it refuses somebody. */
function encrypt(socket: Socket, { certificate, tls: more }: Behaviour, then: (encrypted: Socket) => void): void {
  const server = tls.createServer({ ...certificate, ...more }, then);
  server.on("tlsClientError", () => {});
  server.emit("connection", socket);
}

function converse(socket: Socket, behaviour: Behaviour, heard: MailServer["heard"], mails: string[]): void {
  const encrypted = socket instanceof tls.TLSSocket;
  let rest = "";
  let inMail = false;
  const answer = (word: string) => {
    const able = word !== "STARTTLS" || behaviour.certificate !== undefined;
    const text = behaviour.answers?.[word] === undefined ? able && usual[word] : behaviour.answers[word];
    if (text === "break") {
      socket.destroy();
    } else if (text !== null) {
      socket.write(`${text || "502 unknown"}\r\n`);
    }
  };
  const hear = (chunk: Buffer) => {
    heard[encrypted ? "encrypted" : "plain"] += chunk;
    rest += chunk;
    for (
      let end = rest.indexOf(inMail ? "\r\n.\r\n" : "\r\n");
      end >= 0;
      end = rest.indexOf(inMail ? "\r\n.\r\n" : "\r\n")
    ) {
      const line = rest.slice(0, end);
      rest = rest.slice(end + (inMail ? 5 : 2));
      if (inMail) {
        inMail = false;
        mails.push(line);
        answer("mail");
        continue;
      }
      const word = line.split(/[ :]/u)[0]?.toUpperCase() ?? "";
      if (word === "EHLO" && behaviour.answers?.EHLO === undefined) {
        const offers = behaviour.offers ?? (encrypted ? ["AUTH PLAIN"] : ["STARTTLS", "AUTH PLAIN"]);
        socket.write(["test", ...offers].map((text, i) => `250${i === offers.length ? " " : "-"}${text}\r\n`).join(""));
        continue;
      }
      inMail = word === "DATA" && behaviour.answers?.DATA === undefined;
      answer(word);
      if (word === "STARTTLS" && !encrypted && behaviour.certificate) {
        socket.off("data", hear);
        encrypt(socket, behaviour, (way) => converse(way, behaviour, heard, mails));
        return;
      }
    }
  };
  socket.on("error", () => {});
  socket.on("data", hear);
  if (!encrypted || behaviour.direct) {
    answer("greeting");
  }
}
