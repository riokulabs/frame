# The MCP server

The server offers nine fixed tools over all actions, and separates risky changes into their own tool so a client can treat them differently. It follows the 2026-07-28 specification (AIN-01). Numbers are starting defaults.

## Tools

| Tool                | Purpose                                          | Changes data |
| ------------------- | ------------------------------------------------ | ------------ |
| describe\_workspace | Collections, fields and links the caller can see | No           |
| search\_actions     | Find actions by words, collection or risk        | No           |
| describe\_action    | Input schema, risk, effects and one example      | No           |
| query\_records      | The shared query format                          | No           |
| get\_record         | One record with chosen fields                    | No           |
| plan\_action        | Dry run                                          | No           |
| run\_action         | Run a low-risk action                            | Yes          |
| run\_risky\_action  | Run or request a risky action                    | Yes          |
| get\_operation      | Progress of long work or an approval             | No           |

A client often remembers permission by tool name. With one tool for every change, allowing a tag edit would also allow a bulk delete. Calling the wrong run tool returns an error naming the right one (AIN-03).

An application can pin up to 12 actions as named tools. This suits frequent tasks. The rest stay behind search.

- Names use only letters, digits and underscores.
- The list is always in the same order. The [tools specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools.md) notes this helps clients cache prompts. Pinned tools may depend on the caller's grant, so that list is not shared between callers.
- Annotations such as read-only are supplied, but the server never relies on them. Clients are told to distrust them.
- Plugin authors supply descriptions. They are reviewed as code, because the model reads them as guidance.

## Requests and results

Input is checked against the action's schema. Invalid input is a tool error with a code, field path and allowed values, so the model can fix it. An unknown tool is a protocol error.

```
{ "resultType": "complete",
  "structuredContent": {
    "data": [{ "id": "0197...", "title": "VPN drops" }],
    "untrusted": ["data[].title"],
    "next": "c_9f2", "truncated": false },
  "content": [{ "type": "text", "text": "{...same JSON...}" }] }
```

| Limit               | Default                                   |
| ------------------- | ----------------------------------------- |
| Records per call    | 20, maximum 100                           |
| Result size         | 24 KB, about 6,000 tokens                 |
| One long text field | 2,000 characters, then a link to the rest |
| search\_actions     | 10 matches, names and summaries only      |
| Call time           | 30 seconds, then an operation ID          |

Results are cut between records, never inside JSON. `truncated` and `next` say what is missing. The caller must ask for long fields by name.

## Resources and prompts

- **Resources** hold the schema, documentation and long field values. Each read is checked like any other read. A resource address is a name, not a permission.
- **Prompts** come from plugins, such as "triage new tickets". They are offered to people and are never run automatically.
- **State** is passed as explicit IDs. The [2026-07-28 release](https://blog.modelcontextprotocol.io/posts/2026-07-28/) removed protocol sessions and deprecated roots, sampling and logging, so the server uses none of them.
- **Long work** uses operation IDs first. The separate tasks extension can be added when clients support it widely.
- **Changes** use `subscriptions/listen` for list changes, fed by the same signals as live updates (CON-12).

## Authorization

The MCP server is an OAuth resource server. Each workspace has its own address, such as `https://app.example.com/w/acme/mcp`. That address is the token's audience (AIN-04).

| Rule                        | Behavior                                                                                                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery                   | Protected resource metadata names the authorization server                                                                                                                                    |
| Audience                    | A token for the REST API or another service gets `401`. One for another workspace gets the answer for a workspace that does not exist ([S-024.3](../../specs/S-024-keep-workspaces-apart.md)) |
| No passthrough              | The caller's token is never sent onward. Outside calls use the workspace's own connection (CON-13)                                                                                            |
| Missing scope               | HTTP `403` with `insufficient_scope`, listing every scope the call needs                                                                                                                      |
| Has scope, lacks permission | Tool error, as in the shared error table                                                                                                                                                      |
| Client registration         | Client ID Metadata Documents first, pre-registration second. The older dynamic registration is off                                                                                            |

These rules follow the [authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization.md), which requires audience checks and forbids accepting or forwarding other tokens. Fetching a client's metadata document is a request to an outside address, so it uses the outbound rules (CON-11).

There are three broad scopes: `read`, `write` and `risky`. They only narrow a grant. Real access still comes from roles and conditions, within the limits of the person the agent acts for (AUT-03). An unattended agent uses a workspace service account instead (IDN-11). A grant names one workspace and may name collections. Token and delegation lifetimes are set in Identity (IDN-12, IDN-13).

A local server over standard input is available for development. It uses a token from the environment and refuses to start against a production configuration.

## Depends on

- AIN-01, BEH-01, CON-01, CON-02: tools are actions behind an edge.
- AUT-02, AUT-03: every read and write uses the same compiled access.
- CON-11, CON-12, CON-13: outbound rules, signals and connections.
- IDN-12, IDN-13: delegation, and an authorization server for our own APIs.
- TEN-01: one address per workspace.

## Affects

- BEH: each action needs a summary, one example and an accurate risk level.
- EXP: screens to list, limit and revoke agent grants.
- DEV: the same tool layer serves `inspect` for coding agents.
