# Tokens, agents and delegated access

Every request has one subject, whose access applies, and optionally one actor, who is acting for them. Tokens, agents, support staff and share links all use this shape.

## Principals

| Principal          | Subject             | Actor         | Limited by                                                           |
| ------------------ | ------------------- | ------------- | -------------------------------------------------------------------- |
| Person             | The member          | None          | Their roles                                                          |
| Personal token     | The member          | The token     | The member's current roles and the token's scopes                    |
| Service account    | The service account | None          | Its own roles                                                        |
| Agent for a person | The member          | The agent     | The member's roles, those of each agent in the chain, and the scopes |
| Support access     | The operator        | None          | The support grant                                                    |
| Share link         | The link            | None          | The records and actions it names                                     |
| Embed token        | The member          | The host page | One screen, and the member's roles                                   |

A **service account belongs to the workspace**, not to a person. It has a responsible contact, but keeps working when that contact leaves. Its access was limited at creation, because nobody can hand out grants they lack. A **personal token** or agent is different: it stays within its person's current access and stops when that person is suspended.

## Tokens

[S-061](../../specs/S-061-the-life-of-a-token.md) decides the life of a token, and [S-042.2](../../specs/S-042-hand-out-and-explain-access.md) what it may do.

- The format is a readable prefix, a public ID, a random secret and a checksum. The prefix lets secret scanners find leaks.
- Only a hash is stored. The secret is shown once (TRU-01).
- Each token names one workspace, its scopes and an expiry. The default is 90 days and the longest is one year.
- Rotation creates a second secret and keeps the first for up to seven days.
- Tokens are accepted only in the authorization header, never in a URL.
- "Last used" is recorded roughly, and tokens unused for 90 days are reported.

**Scopes** are named bundles of permissions, such as `content:read`. MCP clients see three broad ones: `read`, `write` and `risky`. A scope can only narrow access. It is never evidence that the subject has a permission.

## Delegation

The form follows [RFC 8693](https://www.rfc-editor.org/rfc/rfc8693.html). The subject stays the subject, and an `act` claim names the actor. When an agent calls another agent, the earlier actors stay in the claim, and we are stricter than that RFC, where only the current one counts for access. Here all of them count: what is passed on is never wider than what it came from, in roles, scopes, workspace and end. So the last agent may only do what the person and every agent before it may do (AUT-03, [RFC 22](../../rfcs/0022-access-rules.md)).

A delegation record stores subject, actor, workspace, scopes, purpose and expiry. It lasts one hour by default. Ending it ends every token and delegation made from it, along the whole chain. The longest chain is three actors.

Version 1 creates delegations through our own action. The standard token exchange endpoint can be added later without changing the model.

## Signing in MCP clients

Each realm that accepts agents acts as an OAuth authorization server for this application's own APIs. The [2026-07-28 MCP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) sets most of the rules.

| Topic                | Our behavior                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client registration  | [Client ID Metadata Documents](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration.md), plus clients an admin registers |
| Dynamic registration | Off. The specification calls it deprecated                                                                                                                           |
| Discovery            | Publish resource and server metadata                                                                                                                                 |
| Audience             | One resource URL per workspace. Any other audience is rejected                                                                                                       |
| Issuer               | Return `iss`, now recommended and expected to become mandatory                                                                                                       |
| Token life           | Access 15 minutes, refresh 14 days, rotated on every use. A refresh secret that comes a second time ends both ([S-061.6](../../specs/S-061-the-life-of-a-token.md))  |
| Missing scope        | 403 with all the scopes needed for that call                                                                                                                         |

The consent page names the client, the redirect host, the workspace and the scopes in plain words. It adds a warning when the client returns only to `localhost`, because [anyone can claim that address](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations.md).

Fetching a client's metadata is an outside request chosen by a stranger. It uses the shared outbound client (CON-11), which must refuse private addresses and redirects, and limit size, time and rate. Better Auth's Node.js fetcher is expected to refuse private addresses, and a test must check this. A workspace can restrict which client domains it accepts.

A token received from a client is never forwarded to another service.

## Guests and share links

- An **anonymous visitor** has the `public` role of the workspace. It starts empty.
- A **guest** is a member with a guest flag. Built-in roles do not apply to guests unless they say so.
- A **share link** is a random secret tied to named records, allowed actions and an expiry. The default is seven days and read-only. It stops working when its creator loses access to the record.
- Share links set `Referrer-Policy: no-referrer`, are not indexed, and can require a password or a verified email.

Sharing itself is a plugin (AUT-04). Core supplies the link principal.

An **embed token** shows one admin screen inside another product. The host's server requests it for a named member, using a service account that an admin allowed to do so. It lasts 10 minutes, works for one screen, one workspace and listed parent origins, and is never stored in a cookie. Embed tokens come with the screens, in the stage First apps.

## Support access

This is planned (IDN-14). Operators never become the customer's user. They act under their own name, with a grant that states the workspace, reason, level and end time.

- Read-only is the default, for one hour and at most eight.
- The workspace chooses whether to approve each request, allow it with notice, or refuse it.
- The workspace sees every action in its own audit log.
- Secrets, tokens, sign-in settings and role changes stay blocked.
- "View as member" shows what a member would see. It is read-only and shows only records the viewer can also read.

## Depends on

- IDN-02, AUT-03: one principal shape, and no token exceeds its subject.
- TEN-03: operators live in the system workspace.
- AUT-04: share links need the sharing plugin.
- AIN-01: MCP clients are the first users of the authorization server.
- CON-11: one outbound client fetches metadata documents.
- TRU-01, TRU-02, TRU-06: write-only tokens, and records of both parties.

## Affects

- AUT-09: automations use service accounts.
- AI: agents need consent, delegation and approval screens.
- Connectivity: edges publish metadata and return scope errors.
- Trust: audit entries need subject and actor.
