# RFC 6: REST, MCP and errors

**Status:** Accepted on December 22, 2026. **Builds on:** CON-01 to CON-07, AIN-01, AIN-03, DEV-09. **Needs:** [RFC 3](./0003-actions.md) and [4](./0004-access-rules.md).

An action is written once. Each edge turns it into its own protocol with fixed rules, so nobody has to design routes or tools by hand. An app may add routes of its own ([RFC 58](./0058-routes.md)).

## The same action twice

REST:

```
POST /api/v1/tickets/0197f0c2-0000-7000-8000-000000000005/close
If-Match: "7"
Idempotency-Key: "k1"
Content-Type: application/json

{ "resolution": "Replaced the cable" }
HTTP/1.1 200 OK
ETag: "8"

{ "id": "0197f0c2-0000-7000-8000-000000000005", "version": 8, "status": "closed" }
```

MCP:

```
{
  "method": "tools/call",
  "params": {
    "name": "run_action",
    "arguments": {
      "action": "ticket.close",
      "requestKey": "k1",
      "input": {
        "id": "0197f0c2-0000-7000-8000-000000000005",
        "version": 7,
        "resolution": "Replaced the cable"
      }
    }
  }
}
```

## Addresses

| Action                | Address                                          |
| --------------------- | ------------------------------------------------ |
| List and create       | `GET` and `POST /api/v1/tickets`                 |
| Read, change, delete  | `GET`, `PATCH` and `DELETE /api/v1/tickets/{id}` |
| Any other action      | POST /api/v1/tickets/{id}/close                  |
| A plugin's collection | /api/v1/csat/surveys                             |
| A plugin's action     | POST /api/v1/csat/surveys/{id}/submit            |

The last two rows follow CON-17. An app's collection therefore cannot have the same plural as an enabled plugin's key.

## Reading

```
GET /api/v1/tickets?filter[status]=open&sort=-updatedAt&select=number,subject&limit=25
```

Anything more complex sends a query document with `QUERY`, or `POST` where that is not available.

**Page size.** REST returns 25 records by default and at most 200. MCP returns 20 and at most 100, because size costs tokens there. Both are in the limits catalog.

## Errors

Every error is Problem Details over REST and the same data as a tool error over MCP:

```
{
  "title": "The record changed after you read it",
  "status": 412,
  "code": "data.version_conflict",
  "current": { "version": 9, "changed": ["priority"] },
  "fix": "Read the record again, compare, and send your change with the new version",
  "retry": false,
  "request": "0af7651916cd43dd8448eb211c80319c"
}
```

These are the errors that closing a ticket can produce:

| Code                   | HTTP | When                                                |
| ---------------------- | ---- | --------------------------------------------------- |
| auth.required          | 401  | No valid sign-in                                    |
| access.denied          | 403  | The person can see the ticket but not close it      |
| access.restricted      | 403  | A restriction did not pass. Its message is included |
| data.not\_found        | 404  | It does not exist, or the person may not see it     |
| request.in\_progress   | 409  | The same request is still running                   |
| action.refused         | 409  | A hook said no                                      |
| state.not\_allowed     | 409  | It is already closed                                |
| data.version\_conflict | 412  | The version is old                                  |
| input.invalid          | 422  | `resolution` is missing                             |
| request.key\_reused    | 422  | The same key came with different input              |
| data.version\_required | 428  | No version was sent                                 |
| limit.exceeded         | 429  | Too many requests                                   |
| system.busy            | 503  | The database stayed busy after 3 tries              |

**Codes have one style.** Every code is `area.reason`, so the first part says where to look (CON-16). The page Edges and standards lists the codes for workspaces, files, imports and sign-in.

## Rejected

- **Hand-written routes.** They drift from the rules.
- **One MCP tool per action.** With hundreds of actions, the list alone would fill the model's context.
- **200 with an error inside.** Proxies, caches and clients could not see that it failed.

## Open

- Should a 412 include the fields that changed? It helps people, but may reveal a field they cannot read. Proposal: only the readable ones.

## Changes

- 2026-12-23, by RFC 36: `request` in place of `trace`, and no `type` yet.
- 2026-12-23, by RFC 37: `fields` in an address is called `select`, as in a question. A filter in the address works only for a field that is not personal.
