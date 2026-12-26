# Events, webhooks and live updates

One ordered feed per workspace supplies webhooks and replay. Live updates look at the same history without it, so all three agree on what happened. The feed is built from the commit record and outbox (DAT-13, BEH-02). Numbers are starting defaults.

[S-060](../../specs/S-060-tell-another-program.md) decides what a receiver gets, who hears of what, and what happens when a call fails.

## Event catalog

Every collection emits `created`, `updated`, `deleted` and `restored`. An action can declare named events, such as `ticket.closed`. `inspect` lists each event with its schema. An undeclared event cannot be emitted. The start of every type, com.example below, comes from eventPrefix in app.config.json (CON-08). Start-up fails if it is missing. A subscription may declare a delay (BEH-20).

The body is a CloudEvents 1.0 JSON event (CON-08):

```
{
  "specversion": "1.0",
  "id": "0197f0c2-...",
  "source": "https://app.example.com/w/acme",
  "type": "com.example.ticket.closed",
  "subject": "ticket/0197...",
  "time": "2026-12-22T14:00:00Z",
  "timestamp": "2026-12-22T14:00:00Z",
  "dataschema": "https://app.example.com/schemas/ticket.closed/3",
  "feed": "f3",
  "position": "48211",
  "data": { "id": "0197...", "version": 8, "changed": ["status"] }
}
```

- [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) treats `source` plus `id` as the identity of an event. A retry or replay keeps the same `id`.
- `timestamp` repeats `time`, because [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) expects `type`, `timestamp` and `data` in the body.
- Events are thin: record ID, version and the names of the changed fields that the receiver may read. They never hold a value. The receiver reads the record.
- A named event, such as `ticket.closed`, reaches only a receiver that may read everything its action may change (S-060.2).
- Classified personal data never goes in the outer attributes, since proxies may log them.

## Feed order

A database sequence is assigned before commit. A slow transaction can therefore appear after a later number was already read, and a reader would miss it. The relay solves this by assigning `position` after commit, under one lock per workspace (CON-09).

| Property                       | Rule                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Order                          | Total within a workspace, none between workspaces                                                                                 |
| Same record                    | Positions follow record versions                                                                                                  |
| Retention                      | 30 days, configurable. Entries come from commit records, not from outbox rows, which are removed 7 days after their job completes |
| Reading                        | GET /api/v1/events?after=f3.48211&types=ticket.\*                                                                                 |
| Expired position               | `410` with the code `feed.expired`                                                                                                |
| Record deleted or hidden since | A `removed` entry with only the ID, and only if the reader could see it before                                                    |
| Values erased                  | The entry stays, without values                                                                                                   |

A cursor names the feed and the position. Restoring a workspace starts a new feed ID, because old positions may describe changes that no longer exist. An old cursor then gets `410` with the code `feed.restarted`. The reader must load its records again and start from the new feed. A live stream receives `reset` for the same reason.

## Outgoing webhooks

An endpoint belongs to a service account (CON-10). Each event is checked against that account's access before sending, and the names of hidden fields are removed (AUT-02, AUT-03). For a deleted record, the check uses the last saved values. If those were erased, an event goes only to accounts that can read the whole collection.

| Topic                         | Behavior                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Signing                       | Standard Webhooks headers with HMAC-SHA256. Ed25519 is optional                 |
| Secret change                 | Both secrets sign for 24 hours. A leaked one can be ended at once               |
| Success                       | Any `2xx` within 15 seconds                                                     |
| Redirect                      | Failure. It is never followed                                                   |
| 410                           | Endpoint is disabled                                                            |
| `429`, `502`, `504`           | The endpoint slows down, and `Retry-After` is obeyed, up to one hour            |
| Retries                       | The standard's schedule, reaching 24 hours after the first attempt, with jitter |
| Continuous failure for 5 days | Endpoint is disabled and its owner is told                                      |
| Order                         | Not guaranteed. Receivers compare `version`, or read the feed                   |

An `ordered` mode is planned (CON-10). It sends one event at a time per record. A failure then delays later events for that record only. Each attempt is stored for 30 days with its status and duration. The text that the other side answers is not shown.

## Outbound network rules

All requests to addresses that users can set go through one client (CON-11). This covers webhooks, integrations, image imports and OAuth metadata.

1. Accept only `https` on port 443, unless the operator allows more.
2. Resolve the name and refuse if any address is private, loopback, link-local, shared carrier or cloud metadata space. Include IPv6 and IPv4-mapped forms.
3. Connect to the address that was checked, so a second DNS answer cannot change it.
4. Follow no redirects. Limit response size and time.
5. Send no framework credentials or internal headers.

Operators can also force traffic through a filtering proxy, which Standard Webhooks recommends. The client is a guard against mistakes and tenants. Plugins are trusted code and could bypass it (FND-05), so production networks should block internal ranges too.

## Live updates

Server-Sent Events is the transport (CON-12). Messages go one way, browsers reconnect by themselves, and ordinary HTTP authentication applies. WebSocket is left to plugins that need two-way traffic, such as presence. [RFC 68](../../rfcs/0068-live-updates.md) has the design:

- A route hands on `data.invoice.changes({ where })`. A message has the ID and the version, never the data. The client then reads normally.
- Nothing goes on after a gap. Each stream begins with `ready`, and the page reads again. So live updates need no position and no feed ([ADR 12](../../decisions/adr/0012-live-updates-read-the-history.md)).
- Before each message, the server asks again who listens and what they may read.
- A record that leaves the caller's view produces `gone`, but only if the caller could see it before. It comes once a minute, so that its moment tells nothing of a hidden change.
- Each server looks once a second what changed, one question for each database, however many people listen.
- When a server stops, its streams end, and the browsers come back spread over some seconds.

## Depends on

- DAT-13, BEH-02, BEH-03: commit record, outbox and jobs.
- AUT-02, AUT-03: access checks for endpoints and streams.
- TRU-01, IDN-11: signing secrets and service accounts.
- FND-02, OPS-02: roles and the SQL-only default.
- TEN-01: one feed per workspace.

## Affects

- BEH-05: rules read the same events.
- EXP: the admin needs delivery logs, resend and live lists.
- OPS: long streams change draining and proxy timeouts during deploys.
- AIN: MCP change notifications use the same signals.
