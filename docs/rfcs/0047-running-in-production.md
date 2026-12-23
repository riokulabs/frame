# RFC 47: Running in production

Status: accepted

Stories: S-033, S-055.2, S-057.5

Decisions used: FND-02, OPS-01, CON-03 (Agreed); IDN-05, OPS-04, TRU-12 (Recommended)

Decisions added or changed: none

## Summary

The command `start` runs an app in production too. It listens without encryption, and a program in front of it, the **proxy**, speaks `https` with the people. Most of this is designed: when an app may start (RFC 31), when it listens and how it stops (RFC 36). This RFC adds what was missing: the cookie of a sign-in in production, and how the app learns from which network address somebody comes when a proxy stands between.

## Example

On the server, next to the proxy:

```
APP__CORE__ENVIRONMENT=production
APP__CORE__PUBLIC_URL=https://desk.example.com
APP__CORE__APP_KEY=…                       # 32 bytes or more, not from a guide
APP__CORE__HOST=127.0.0.1                  # the proxy is on this computer
APP__CORE__PROXIES=["127.0.0.1"]
APP__CORE__DATABASE_NAME=desk              # and the rest of the database
```

`start` then does this, in this order. The first four are designed, and stand here so that they can be read in one place:

| Step                                        | If it is not so                          | Rule                  |
| ------------------------------------------- | ---------------------------------------- | --------------------- |
| The settings are right                      | It ends, and names all faults at once    | RFC 10                |
| The key and the address for people are safe | It ends with `security.unsafe_start`     | RFC 31 rules 5 to 7   |
| The database fits this release              | It waits, or ends if waiting cannot help | RFC 20 rules 36 to 38 |
| The app has its port, and says "not ready"  | It ends with `server.cannot_listen`      | RFC 36 rules 1 to 3   |
| The plugins have started: "ready"           | It ends, and nobody was sent to it       | RFC 11, RFC 36 rule 5 |

A request comes from Ana at `198.51.100.7`, through the proxy at `127.0.0.1`. The proxy adds `X-Forwarded-For: 198.51.100.7`. The app takes that for her address, because it knows the proxy. If Ana had sent such a line herself, hers would stand before it, and would not count.

## Rules

### Starting

1. `start` is the same command in development and in production, without an option for it. `core.environment` alone decides (RFC 31 rule 1). It never changes a table: `migrate expand` runs before it, as a step of its own.
2. In production, the log gets the entry `server.listening` with the port, once the app listens. It has no host and no address, because an entry holds no text (RFC 30 rule 14).
3. In production, `core.host` has no default. Without it, `start` ends with `settings.missing`, together with all other faults. So nobody opens an app to a network by leaving something out. In a container it is `0.0.0.0`.

### Behind a proxy

4. The app speaks HTTP/1.1 without encryption. The address for people is `core.publicUrl`, and nothing in a request changes it. `X-Forwarded-Proto`, `X-Forwarded-Host` and `Forwarded` count for nothing.
5. `core.proxies` is a new setting: a list of at most 50 network addresses, each an IPv4 or IPv6 address or a network such as `10.0.0.0/8`. By default it is empty. It can only come from outside the app, as RFC 31 rule 3 has it for the word. Another form gives `settings.invalid_value`. So does a network larger than `/8` for IPv4 or `/7` for IPv6: with `0.0.0.0/0`, everybody could choose their address. The same holds for a network of IPv6 with addresses of IPv4 in it, so one that begins with `::ffff:` counts as that network of IPv4, and one that holds all of `::ffff:0:0/96`, such as `::/7`, is refused.
6. The **sender** of a request is the address at the other end of the connection. If that is in `core.proxies`, the last address in `X-Forwarded-For` takes its place, and so on from right to left, until one is not in the list or none is left.
7. Several lines of `X-Forwarded-For` count as one, in their order. A port after an address is left out, and so are the brackets of an IPv6 address. An IPv4 address in the form of IPv6 is that IPv4 address, in both ways to write it: `::ffff:198.51.100.7` and `::ffff:c633:6407` are `198.51.100.7`. An entry that is no address ends the search, and the last address found is the sender.
8. The sender is for counting tries (S-033.2) and for the record of who was in the data (S-080). No edge, action or plugin gets it, and no entry of the log has it.
9. If a request has `X-Forwarded-For` and comes from an address that is not in `core.proxies`, the log gets the warning `server.unknown_proxy`, once for each start and without the address. Otherwise everybody would share the address of the proxy, and 100 wrong passwords of one stranger would lock out all.

### Signing in

10. In production, the cookie of a sign-in is `__Host-sign-in`, with `Secure` and otherwise as RFC 45 rule 25 has it. The name of development does not count there, nor this one in development.
11. Whoever opens the app without `https` cannot sign in: the browser then sends an `Origin` with `http`, and that gives `auth.cross_site` (RFC 45 rule 23, RFC 36 rule 19). The guide has the proxy lead `http` on to `https`.
12. RFC 45 rule 1 still holds: until failures are counted, mail is sent and common passwords are refused, the addresses for signing in give `request.unknown_address` in production. Everything else answers. The RFC that brings these three opens them, and changes nothing here.

## Tables and types

```ts
// settings of core (RFC 31)
readonly proxies: readonly string[];

// http
export function signInCookie(mode: AppMode, port: number): { readonly name: string; readonly secure: boolean };
/** Rules 6 and 7. `forwarded` is the header as Node.js joins its lines. */
export function senderOf(connection: string, forwarded: string | undefined, proxies: BlockList): string; // node:net
```

```
packages/core/http/src/request/sender.ts
packages/core/http/src/accounts/cookie.ts
```

## Errors

| Code                     | When        | What to do                                                             |
| ------------------------ | ----------- | ---------------------------------------------------------------------- |
| `settings.invalid_value` | Rule 5      | Write an address, or a network that is not larger than the rule allows |
| `settings.missing`       | Rule 3      | Set `core.host`                                                        |
| `server.unknown_proxy`   | Rule 9, log | Name the proxy in `core.proxies`, or have it leave out the header      |
| `server.listening`       | Rule 2, log | Nothing: it is no error                                                |

## Security and tenancy

- **A made-up address:** only what a named proxy wrote counts. Whoever reaches the app past the proxy counts with the address of their own connection, whatever they write.
- **Reached past the proxy:** in a container the app has to listen at every address, because the proxy is somewhere else. The guide has `127.0.0.1` if both are on one computer, and otherwise a network that only the proxy reaches. Over such a way nobody signs in with a browser (rule 11), and a token would be sent in readable form.
- **A proxy that keeps answers:** each one says `no-store` unless its edge says otherwise (RFC 36 rule 36).
- **Workspaces:** nothing here depends on one.

## What we did not choose, and why

| Not chosen                               | Why                                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Encryption in the app itself             | Certificates that have to be renewed, for a task that every proxy does. It can be added without changing a rule here |
| A command or option for production       | One more place that can say something else than `core.environment`                                                   |
| The number of proxies in place of a list | Whoever reaches the app past the proxy could then write their address themselves                                     |
| Believing every `X-Forwarded-For`        | Everybody chooses their address, and no try is ever counted twice                                                    |
| Reading `Forwarded` as well              | Two headers can say two things. Few proxies write it by themselves                                                   |
| Refusing to start without `core.proxies` | An app can stand behind something that passes the connection on as it is, and then the list is rightly empty         |

## Not decided here

- Counting tries, mail, and the list of common passwords: the next RFC on signing in.
- The first person of an app (S-059), and an address for each workspace (RFC 36 rule 14 has the hosts).
- `Strict-Transport-Security`: until then, the example of the proxy sets it.
- The image, and a tested example of a proxy (S-055).

## Changes to other RFCs

- **RFC 30:** the events `server.listening` and `server.unknown_proxy`.
- **RFC 31:** the setting `core.proxies`.
- **RFC 36:** rule 1 no longer has `0.0.0.0` as the default in production. The network address of the sender is no longer open.
- **RFC 45:** rule 25 no longer says "will be".

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 4   | A process in production on both databases: "not ready", then "ready", the entry in the log, and no table changed. With each of the three headers of rule 4: the same answer. Without the key, the address for people and `core.host`: one run names all three |
| 5        | An address and a network of each kind. A name, a port, `/33`, `0.0.0.0/0`, `::ffff:0:0/96`, `::/7`, 51 entries, and the setting in `app.config.json`: refused                                                                                                 |
| 6, 7     | One proxy and two in a row. A line that the sender wrote first. No proxy named. All entries named. IPv6 with brackets and port, an address of IPv4 in both forms of IPv6, `unknown`, an empty header, and two lines over a real connection                    |
| 8, 9     | A request behind a proxy that nobody named: one warning, also after the second request. The log, the edge and the action do not have the address                                                                                                              |
| 10 to 12 | The cookie in both modes, compared whole, and each one in the other mode: `auth.required`. `Origin` with `http` in production: `auth.cross_site`. Each address for signing in, in production: `request.unknown_address`                                       |

**Tried** with Node.js 26: rules 6 and 7 with `net.BlockList`, on 15 cases, and two lines of the header over real connections to `127.0.0.1`, `0.0.0.0` and `::`. All give the right sender once an address of IPv4 in the form of IPv6 is changed back in both ways to write it. Node.js itself gives the proxy as `::ffff:127.0.0.1` when the app listens at `::`. A search through 1,800 entries took 1.5 ms.

## Changes

- 2026-12-23, rule 5: a network of IPv6 can hold all addresses of IPv4. `net.BlockList` finds `198.51.100.7` in `::ffff:0:0/96` and in `::/7`.
