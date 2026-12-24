# How an action becomes an API

An action is written once, and each edge maps it to its protocol by fixed rules, so nobody has to design a route, tool or mutation for it. An app may also have routes written by hand ([RFC 58](../../rfcs/0058-routes.md)); this page is not about them. This page adds the mapping, query syntax, versioning, idempotency and limit headers to "Edges and standards". Numbers are starting defaults, not measured results.

## One action, four protocols

The example is `ticket.close` with input `id` and `version` (BEH-01, CON-01).

| Edge    | Call                                                                                           | Expected version | Repeat key                 |
| ------- | ---------------------------------------------------------------------------------------------- | ---------------- | -------------------------- |
| REST    | POST /api/v1/tickets/{id}/close                                                                | If-Match: "7"    | Idempotency-Key: "k1"      |
| MCP     | `tools/call` on `run_action` with `{"action":"ticket.close","input":{"id":"...","version":7}}` | In `input`       | Tool argument `requestKey` |
| GraphQL | mutation { ticketClose(input:{id:"...", version:7}) { ticket { id } } }                        | In `input`       | `Idempotency-Key` header   |
| RPC     | TicketService.Close(CloseTicketRequest)                                                        | Message field    | Metadata `idempotency-key` |

An input field can have a role: `target`, `version` or `workspace`. An edge uses roles to decide where a value travels. The action sees the same input every time (CON-04).

- REST takes `version` only from `If-Match`, which needs an exact match with the ETag. A second copy in the body is rejected. A client that wants to ignore counter and tag changes sends expectedEditVersion in the input instead (DAT-19). A replacing write with neither returns 428.
- JSON Merge Patch replaces whole arrays. To add or remove links, the body of the `PATCH` has an object in place of the list, such as `{"tags":{"add":["..."],"remove":["..."]}}`. That needs no version (DAT-06), and the type of the body is then `application/json` ([RFC 37](../../rfcs/0037-rest-and-its-description.md)). Nested content changes through an operation list, such as move or set, addressed by block ID. Merge patch is not accepted for it.
- An action that starts long work returns `202` with an operation URL. MCP returns the same operation ID as a handle.
- An action can opt out of an edge. It cannot have different permissions on different edges.

A plugin’s collections live under its key, such as `/api/v1/csat/surveys`, and its actions follow the same pattern: `POST /api/v1/csat/surveys/{id}/submit` (CON-17). A collection of the application cannot have the same plural as an enabled plugin’s key. The build refuses it.

## Reading over REST

Simple reads use `GET`. Anything with nesting, `or` or relation filters uses `QUERY` with a JSON body, or its `POST` alternative (CON-05).

```
GET /api/v1/tickets?filter[status]=open&filter[dueAt][lt]=2027-01-01T00:00:00Z&sort=-createdAt&select=title&limit=50

QUERY /api/v1/tickets
Content-Type: application/json

{"where":{"or":[{"field":"status","op":"eq","value":"open"},
   {"field":"priority","op":"eq","value":"high"}]},
 "select":["title"],"sort":["-createdAt"],"limit":50}
```

| Rule              | Default                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------- |
| Page size         | 25, maximum 200. MCP allows 100                                                         |
| `GET` filters     | 10, joined by `and`, own fields only                                                    |
| Total count       | Off. `count=exact` costs extra and can be refused                                       |
| Unknown parameter | `400` with the parameter name                                                           |
| Cursor            | Opaque, encrypted, tied to the query, the caller and the workspace. It does not run out |

The body is the shared query document without its “from” part, which the path supplies (DAT-20). Both forms compile to one condition language (DAT-11). Sensitive filter values belong in the body form, because URLs appear in logs.

## Versions

Two things change at different speeds, so they are versioned separately (CON-06).

- **Protocol rules** are the framework's part: error shape, pagination and filter syntax. They have a major number in the path, `/api/v1`. Two majors can run together.
- **The application's contract** comes from its schema. It changes by addition. CI compares the generated contract with the committed one and fails on a removal, a new required input or a narrower type.

A breaking schema change follows the expand and contract steps used by migrations (OPS-01). Planned: the old name stays usable as an alias, is marked deprecated and gets `Deprecation` and `Sunset` headers. Today a renamed or removed field breaks the contract, and has to be accepted openly ([S-043.5](../../specs/S-043-let-another-program-work-with-the-app.md)).

The TypeScript client is generated from the internal model. Other languages use the OpenAPI file. Planned: the client carries a hash of the contract it was built from, and warns when that of the server differs. How it learns the server's hash is not designed yet.

## Safe repeats

The idempotency row is saved in the same transaction as the write (CON-07). Its unique key is workspace, caller, action and key. Each token and each agent is a caller of its own ([S-043.4](../../specs/S-043-let-another-program-work-with-the-app.md)).

| Case                               | Result                                   |
| ---------------------------------- | ---------------------------------------- |
| Same key and same input, finished  | The stored result, without running again |
| Same key, different input          | 422                                      |
| First request still running        | Wait up to 2 seconds, then `409`         |
| First request rolled back          | No row exists, so the repeat runs        |
| Result contained a one-time secret | `409` with `request.replay_unavailable`  |

The status codes follow the [Idempotency-Key draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/), now at version 09 and still not an RFC. Keys last 24 hours. The key is optional for people. It is required for agents on risky actions. The generated client always sends one for `POST`.

A create may also carry a UUIDv7 made by the client. It is checked inside the workspace. A repeat with the same content counts as done for whoever created the record and may still read it. Everything else returns `409` ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)).

## Limits

Planned: each request has a cost. The error names the limit that refused it (SHR-02). `Retry-After` is always sent with `429`.

The [RateLimit draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/) is at version 12. It now describes available quota with `a`, where older drafts used other names. Copying examples from older articles would produce the wrong header. The edge has a setting with three values: `off`, `draft-12` and `final`. The default is `off`.

## Depends on

- BEH-01: one action definition feeds every edge.
- CON-01, CON-02, CON-03: edge boundary, shared errors and strict input.
- DAT-04, DAT-05, DAT-11, DAT-20: the internal model, stable IDs, conditions and the query document.
- DAT-06, DAT-07: versions and retryable transactions.
- OPS-01: the expand and contract cycle.
- SHR-02: the limits catalog.

## Affects

- EXP-01: the admin uses this query syntax and client.
- AIN-01: MCP tools reuse the same input roles and errors.
- DEV: `inspect` must show each action's routes, roles and contract hash.
- EVO: the contract file is the record of what may not break.
