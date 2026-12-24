// One connection for one call, to an address that was checked, and only to who proves its name (RFC 48 rules 18, 22 to
// 24 and 26). The request is not even written before that.
import type { LookupAddress } from "node:dns";
import { connect as connectTcp, isIP, type LookupFunction, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { Failed } from "./failed.ts";

/** Without the brackets that an address of IPv6 has in a URL. */
export const hostOf = ({ hostname }: URL): string => hostname.replace(/^\[|\]$/gu, "");
export const portOf = ({ port, protocol }: URL): number => Number(port || (protocol === "https:" ? 443 : 80));

/** `ended` closes the connection, at whatever point it is. */
export function connect(url: URL, addresses: readonly LookupAddress[], ended: AbortSignal): Promise<Socket> {
  ended.throwIfAborted();
  const host = hostOf(url);
  const isEncrypted = url.protocol === "https:";
  // The name is not asked for again: by now it could lead elsewhere.
  const lookup: LookupFunction = (_name, _options, done) => done(null, [...addresses]);
  const options = { host, port: portOf(url), lookup, autoSelectFamily: true };
  const socket = isEncrypted
    ? connectTls({
        ...options,
        // A number has no name to ask for. Its certificate has to be for the number.
        servername: isIP(host) === 0 ? host.replace(/\.$/u, "") : "",
        // Said here, because NODE_TLS_REJECT_UNAUTHORIZED=0 would otherwise switch the proof off.
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
      })
    : connectTcp(options);
  ended.addEventListener("abort", () => socket.destroy(), { once: true });
  return new Promise((resolve, reject) => {
    let isThere = false;
    socket.once("connect", () => {
      isThere = true;
    });
    // It stays for later errors too: without it, one of them would end the program.
    socket.on("error", () => reject(new Failed(isThere ? "not_proven" : "unreachable")));
    socket.once("close", () => reject(new Failed("unreachable")));
    socket.once(isEncrypted ? "secureConnect" : "connect", () => resolve(socket));
  });
}
