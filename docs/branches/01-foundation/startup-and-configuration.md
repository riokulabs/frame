# Startup, shutdown and configuration

A process either starts completely or exits with one clear error. It never runs with part of its plugins missing, because replicas would then behave differently.

## Startup order

The same steps run in every role (FND-02, FND-11). [S-014](../../specs/S-014-start-and-stop-plugins.md) lists them in order under "Limits", with what happens when one fails. In short: everything that can be checked without a network or a database is checked first, then the app waits for its databases, and then the plugins start one after another.

- The server listens once the database fits, and before the first plugin starts ([RFC 36](../../rfcs/0036-answering-requests.md)). It says no until the app is running ([S-055.2](../../specs/S-055-replace-a-server-while-people-work.md)).
- Web and worker accept the schema version they were built for and the one beside it, while the change is still in its expand stage (OPS-01).
- The database of an isolated workspace never holds up the start. If it is down or too far behind, only that workspace is unavailable.
- `start` must not require an outside service to be up. A search engine that is down makes that capability degraded, not the process dead.
- Each plugin has 10 seconds to start. That matches Fastify, which [stops waiting for a plugin after 10,000 ms](https://fastify.dev/docs/latest/Reference/Server/) by default.
- The control plane has its own connection name, even when single mode keeps it in the same physical database (TEN-15).
- Several machines need shared file storage. Processes compare a storage ID at startup and refuse a mismatch.
- `migrate` does its work and exits. It starts no plugin and never serves.
- Web and worker may share one process for development and small installs. `migrate` always stays separate.

## Shutdown order

[S-055](../../specs/S-055-replace-a-server-while-people-work.md) says what people notice when a server stops, and [S-014](../../specs/S-014-start-and-stop-plugins.md) how the plugins stop. The limits are 5 seconds of still answering, 25 seconds to finish work and 40 seconds in total (OPS-04). The order:

1. On the stop signal, ready becomes false while requests are still served.
2. Web goes on answering for 5 seconds, then takes no new connection, and what runs has until second 30. Live updates end at second 5 ([RFC 68](../../rfcs/0068-live-updates.md) rule 42). What is left at second 30 is broken off, any other long stream too: its `signal` is aborted ([RFC 36](../../rfcs/0036-answering-requests.md) rules 37 and 38).
3. Worker stops claiming. Running jobs get an abort signal. Unfinished ones release their lease and run again elsewhere (BEH-03).
4. Plugins stop in reverse start order, at most 5 seconds each and within the total.
5. Database pools close, telemetry flushes, and the process exits.

At the hard limit, the process exits and names what was still running. A second signal exits at once. An uncaught exception takes the same path with a 5-second limit, because process state can no longer be trusted.

## Request defaults

Fastify ships with [no request, connection or handler timeout](https://fastify.dev/docs/latest/Reference/Server/). We set safe values: 10 seconds for everything before the body, 10 seconds for the body and 30 seconds for the answer ([RFC 36](../../rfcs/0036-answering-requests.md)). Longer times for a stream or an upload are planned.

## Two kinds of setting

|                              | Structure                                                     | Deployment                             |
| ---------------------------- | ------------------------------------------------------------- | -------------------------------------- |
| Examples                     | Enabled plugins, chosen providers, what a plugin may write    | URLs, pool sizes, secrets, log level   |
| Source                       | `app.config.json` in Git, read as data and never run (FND-21) | Environment variables or mounted files |
| Differs between environments | Never                                                         | Yes                                    |
| Changing it                  | Pull request and build                                        | Restart                                |

The setting `core.environment` is `development`, `test` or `production`. Only with `development`, and with a database that comes from the same place, an app runs in development. In every other case it runs in production, and an unsafe one does not start ([RFC 31](../../rfcs/0031-a-safe-start.md)). It only comes from outside the app. There is no other named environment with its own behavior, which removes the "works in staging" class of fault (FND-07).

Values are applied in this order, and later ones win: plugin default, `app.config.json`, mounted file, environment variable.

## Validation

[S-012](../../specs/S-012-settings-and-secrets.md) has the rules. A plugin states its settings in its manifest (FND-10), all of them are checked before any plugin runs, and a plugin gets only its own.

- A short mark shows whether two servers have the same settings. It says nothing about a secret.
- What a workspace sets for itself is data. It lives in the database and changes through actions ([S-046](../../specs/S-046-settings-of-a-workspace.md)).

## Secrets

A setting never holds a secret. It holds a reference such as `env:SMTP_PASSWORD` or `file:/run/secrets/smtp`.

- `env` and `file` are the only two for now ([S-012.3](../../specs/S-012-settings-and-secrets.md)). Stores such as a vault may follow as drivers.
- The value arrives wrapped. Printing, logging or serializing it shows `[secret]`. Code must call `reveal()` to use it.
- A new value needs a new start. Changing a secret while the app runs comes later.
- A missing or empty secret stops startup. The error names the reference, never the value.

Secrets that a workspace types in while the app runs follow [S-048](../../specs/S-048-secrets-and-addresses-of-a-workspace.md).

## Depends on

- FND-02: defines the three roles.
- FND-08: supplies the lock file that is checked at the start.
- FND-10: supplies each plugin's settings schema.
- OPS-01: decides which schema versions a process accepts.
- BEH-03: provides job leases for a clean worker stop.
- OPS-04: sets readiness rules and shutdown limits.

## Affects

- Operations: health signals, exit reasons and rollout order.
- Trust: covers only runtime secrets, since deployment secrets are handled here.
- Developer experience: every startup error needs a code and a fix (DEV-01).
- Tenancy: outdated workspace databases fail per workspace, not per process.
