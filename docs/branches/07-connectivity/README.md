# 7. Connectivity

Connectivity is how requests come in, events go out and other systems stay in step.

## Main parts

| Part                | What it covers                                     |
| ------------------- | -------------------------------------------------- |
| Edges               | REST, MCP, GraphQL and RPC packages                |
| Events and webhooks | Delivery, retries and catching up                  |
| Integrations        | Connections to other systems and their credentials |
| Two-way sync        | Matching records, field ownership and conflicts    |
| Email and chat      | Incoming and outgoing messages                     |

## Connects to

- **Behavior** supplies the actions that edges expose.
- **Identity** identifies each caller.
- **Trust** protects credentials and signs webhooks.

## Direction so far

- Each protocol is an optional package that follows its published standard.
- An edge never reaches data directly.
- Events are saved with the change that caused them, then delivered.

## Detail pages

- Edges and standards: which standards apply, the shared error codes and strict input
- How actions become APIs: how one action maps to each protocol, with queries, versions and safe repeats
- Events and live updates: event format, feed order, webhooks, outbound network rules and streams
- Integrations, sync and email: connections, incoming messages, field ownership, conflicts, email and chat
