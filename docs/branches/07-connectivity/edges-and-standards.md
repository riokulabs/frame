# Edges and standards

An **edge** is an optional package that exposes actions over one protocol. An application installs one or several, and each follows the published standard for its protocol. Here “edge” means the boundary of the system, not an edge runtime.

| Package        | Protocols                  | Main standards                                        | Status                            |
| -------------- | -------------------------- | ----------------------------------------------------- | --------------------------------- |
| `edge-rest`    | HTTP and JSON              | RFC 9110, OpenAPI 3.2, JSON Schema 2020-12            | Version 1                         |
| `edge-mcp`     | MCP over Streamable HTTP   | MCP 2026-07-28, JSON-RPC 2.0                          | Version 1                         |
| `edge-graphql` | GraphQL                    | September 2025 specification, GraphQL over HTTP draft | After version 1                   |
| `edge-rpc`     | gRPC, gRPC-Web and Connect | Protocol Buffers 3, gRPC status codes                 | After version 1, prototyped early |

## Edge contract

An edge does three things: decode the request into action input, run the action, and encode the result or error. Who asks, and for which workspace, is settled before the edge is called, and the edge cannot choose another ([RFC 36](../../rfcs/0036-answering-requests.md)). It cannot reach the `data` package, so no protocol can skip access rules. It imports only the SDK and contracts, and reaches plugins through the action catalog.

- Shared HTTP hosting, authentication, limits and tracing live in one package used by every edge.
- Edges can share a process or be deployed and scaled separately.
- A protocol-specific feature needs an explicit annotation on the action. The action itself never sees the protocol.
- One conformance suite runs the same actions through every edge and compares results, errors and access decisions.

## One error model

| Situation                           | HTTP | gRPC                 | MCP            |
| ----------------------------------- | ---- | -------------------- | -------------- |
| Malformed request                   | 400  | `INVALID_ARGUMENT`   | JSON-RPC error |
| Invalid, unknown or forbidden field | 422  | `INVALID_ARGUMENT`   | Tool error     |
| Not signed in                       | 401  | `UNAUTHENTICATED`    | HTTP 401       |
| Readable record, action not allowed | 403  | `PERMISSION_DENIED`  | Tool error     |
| Missing or unreadable record        | 404  | `NOT_FOUND`          | Tool error     |
| Unique value already used           | 409  | `ALREADY_EXISTS`     | Tool error     |
| Record changed since it was read    | 412  | `ABORTED`            | Tool error     |
| Rate limit reached                  | 429  | `RESOURCE_EXHAUSTED` | Tool error     |

REST errors use Problem Details (RFC 9457). GraphQL returns the same codes in `extensions.code`. MCP reports input problems as [tool errors](https://modelcontextprotocol.io/specification/2026-07-28/server/tools.md), because models can read those and correct themselves.

### Further codes

| Code                                      | HTTP                                        | gRPC                  | What the caller does                                                      |
| ----------------------------------------- | ------------------------------------------- | --------------------- | ------------------------------------------------------------------------- |
| `auth.missing_scope`                      | 403 with `insufficient_scope`               | `PERMISSION_DENIED`   | Request the listed scopes. On MCP this is also HTTP 403, not a tool error |
| `auth.step_up_required`                   | 401 with `insufficient_user_authentication` | `UNAUTHENTICATED`     | Sign in again. Tokens cannot do this                                      |
| `auth.cross_site`                         | 403                                         | Not used              | Send the change from an allowed origin                                    |
| `system.busy`                             | 503                                         | `UNAVAILABLE`         | Retry with the same key                                                   |
| `data.index_building`                     | 503                                         | `UNAVAILABLE`         | Retry later, or query without that field                                  |
| `workspace.read_only`                     | 403                                         | `FAILED_PRECONDITION` | Read the reason. A move also gives a retry time                           |
| `workspace.suspended`                     | 403                                         | `PERMISSION_DENIED`   | Contact the workspace owner                                               |
| `workspace.unavailable`                   | 503                                         | `UNAVAILABLE`         | Retry. It covers a database outage and a move in progress                 |
| `limit.exceeded`, for a stored amount     | 429                                         | `RESOURCE_EXHAUSTED`  | Free space or raise the plan. Waiting does not help                       |
| `file.too_large`, `file.kind_not_allowed` | 413, 415                                    | `INVALID_ARGUMENT`    | Change the file                                                           |
| `file.not_ready`                          | 409                                         | `FAILED_PRECONDITION` | Wait until the checks finish                                              |
| `import.check_stale`                      | 412                                         | `ABORTED`             | Run the check stage again                                                 |

An event cursor from before a workspace restore returns 410 with `feed.restarted`, and one that is older than what is kept with `feed.expired` (gRPC `OUT_OF_RANGE`). The reader loads its records again ([S-060.1](../../specs/S-060-tell-another-program.md)).

A hook that refuses returns 409 with action.refused (gRPC FAILED\_PRECONDITION). RFC 6 lists the codes one action can return. Every error has a code of the form area.reason (CON-16), a class, whether a retry can help and, for limits, the limit ID with allowed and actual values. Two situations are not errors:

- **Merged record** ([S-068.2](../../specs/S-068-one-record-under-several-names.md)). The old ID returns 200 with the surviving record. `Content-Location` and `mergedFrom` show the change.
- **Partial or degraded result.** Search returns 200 with `partial: true` or `degraded: true`, never an empty list that hides a failure.

The step-up response follows [RFC 9470](https://www.rfc-editor.org/rfc/rfc9470.html). Shared HTTP hosting also checks the origin of cookie-based changes (IDN-05) and publishes the OAuth discovery documents (IDN-13) for every HTTP edge.

## REST rules

[S-043](../../specs/S-043-let-another-program-work-with-the-app.md) decides what another program can rely on.

- **Methods.** `GET` for simple reads, `POST` to create, `PATCH` with JSON Merge Patch (RFC 7396) to update, and `DELETE` to remove. Other actions use `POST /tickets/{id}/close`.
- **Complex reads.** Use the [HTTP QUERY method](https://www.rfc-editor.org/rfc/rfc10008.html), published as RFC 10008 in June 2026. A `POST` alternative exists for proxies and clients that do not support it yet.
- **Concurrency.** A record’s `version` is its `ETag`. Updates that replace values require `If-Match` or expectedEditVersion in the input, and return 428 when both are absent. If-Match succeeds only on an exact match. expectedEditVersion ignores counter and tag changes (DAT-19). No request can overwrite a value without one of the two ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)). The one exception: a program that names a record by an outside ID can say that it overwrites ([S-068.5](../../specs/S-068-one-record-under-several-names.md)). Array items and nested blocks use their own actions, because JSON Merge Patch can only replace a whole array.
- **Pagination.** Cursor-based, 25 records by default and at most 200, with a `Link` header (RFC 8288) and the cursor in the body.
- **Deprecation.** `Deprecation` (RFC 9745) and `Sunset` (RFC 8594) headers.
- **Drafts.** `Idempotency-Key` and `RateLimit` are still IETF drafts. They are supported behind a compatibility setting, because their syntax may change.

OpenAPI 3.2 is the primary output, since it can describe QUERY. A 3.1 version is also generated for older tools.

## Strict input

JSON edges reject unknown fields, forbidden fields and wrong types. They never remove a field silently, and never turn the string `"5"` into a number.

The framework therefore turns off `removeAdditional` and `coerceTypes` for request bodies. It also uses Ajv’s 2020-12 build, because the schemas follow that version. Query strings are text by nature, so their values are still parsed by declared type.

## Where standards conflict with our rules

| Conflict                                                                                                                 | Decision                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Protocol Buffers [keep unknown fields](https://protobuf.dev/programming-guides/proto3/) so old and new versions can talk | `edge-rpc` accepts and ignores them. Known but forbidden fields are still rejected         |
| Protocol Buffers field numbers can never change or be reused                                                             | A committed lock file maps each stable field ID to its number, and retires deleted numbers |
| gRPC needs HTTP/2                                                                                                        | `edge-rpc` can use its own port                                                            |
| GraphQL lets clients request deeply nested data                                                                          | Depth and cost limits come from the shared query planner                                   |

When a standard and a convenience conflict, the standard wins. A deviation needs a written reason in this section.

## Integrations and delivery

- Outgoing events come from the outbox. Receivers can also read a replay feed to catch up on missed deliveries.
- Incoming messages are matched to an external ID in the same transaction that saves them. An email Message-ID alone is not a safe unique key.
- Records keep a map of their IDs in other systems. Rules for conflicts, echoes and remote deletes are on the page Integrations, sync and email.
