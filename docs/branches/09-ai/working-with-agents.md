# Working with agents

Agents have two separate jobs: building with the framework, and working inside a running project. Both rely on the same schema and action definitions that people use.

## Agents building a project

- There is one documented way to do each common task, with no hidden globals.
- `inspect --json` reports the schema, plugins, capabilities, actions and routes.
- Errors include a stable code, a source location and a suggested fix.
- `AGENTS.md` is generated from the installed plugin versions, so guidance matches the code.
- Contract tests tell an agent whether its plugin or fork is correct.
- CI runs coding agents on a fixed set of real tasks. A lower success rate is treated as a regression.

## Agents working in a project

- An MCP server is included. The [2026-07-28 MCP specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/) is stateless, so any replica can answer any request.
- Agents have their own identity, scoped permissions and audit trail. An agent acting for a person can never exceed that person’s access. An unattended agent uses a workspace service account with its own roles.
- Every agent token is bound to one workspace.
- Actions declare their risk. Every action has a dry run ([S-051.5](../../specs/S-051-run-an-action.md)). A risky action is held until a person approves that exact request in our own signed-in interface.
- AI writes pass the same validation as everyone else’s.
- The server exposes nine fixed tools, including action search, rather than one tool per action.
- Stored content is marked as untrusted data, because a ticket or article may contain prompt injection.
