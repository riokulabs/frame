# Startup, shutdown and configuration

A process either starts completely or exits with one clear error. It never runs with part of its plugins missing, because replicas would then behave differently.

## Startup order

The same phases run in every role (FND-02, FND-11).

| #   | Phase     | What happens                                                                                                    | On failure                      |
| --- | --------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 1   | Configure | Read settings, validate all of them, resolve secret references                                                  | Exit and list every bad setting |
| 2   | Health    | Open the health listener. Live is true, ready is false                                                          | Exit                            |
| 3   | Verify    | Check the Node.js version, then compare installed plugins with the committed lock file (FND-08)                 | Exit and name what differs      |
| 4   | Register  | Load the compiled IR and plugin code. Plugins hand over factories and contributions. No network or database use | Exit and name the plugin        |
| 5   | Freeze    | Registries become read-only                                                                                     | Not applicable                  |
| 6   | Connect   | Read the workspace directory, or its snapshot, and reach one database with a compatible schema                  | Stay unready and keep retrying  |
| 7   | Start     | Call each plugin's `start` in dependency order, 10 seconds each                                                 | Exit and name the plugin        |
| 8   | Serve     | Web listens. Worker begins claiming jobs. Ready becomes true                                                    | Exit                            |

- Web and worker accept the schema version they were built for and the one beside it, while the change is still in its expand stage (OPS-01).
- Workspace databases open on first use. One that is too far behind fails only for its own workspaces and does not block startup.
- `start` must not require an outside service to be up. A search engine that is down makes that capability degraded, not the process dead.
- The 10-second limit matches Fastify, which [stops waiting for a plugin after 10,000 ms](https://fastify.dev/docs/latest/Reference/Server/) by default.
- The control plane has its own connection name, even when single mode keeps it in the same physical database (TEN-15).
- Several machines need shared file storage. Processes compare a storage ID at startup and refuse a mismatch.
- `migrate` runs phases 1 to 6, does its work and exits. It never serves.
- Web and worker may share one process for development and small installs. `migrate` always stays separate.

## Shutdown order

Operations sets the time limits: 5 seconds to leave the load balancer, 25 seconds to finish work and 40 seconds in total (OPS-04). Foundation sets the order:

1. On the stop signal, ready becomes false while requests are still served.
2. Web closes long-lived streams, then drains. [Fastify runs its pre-close hooks while requests are still active and answers late arrivals with 503](https://fastify.dev/docs/latest/Reference/Server/), so streams close there.
3. Worker stops claiming. Running jobs get an abort signal. Unfinished ones release their lease and run again elsewhere (BEH-03).
4. Plugins' `stop` runs in reverse start order, at most 5 seconds each and within the total.
5. Database pools close, telemetry flushes, and the process exits.

At the hard limit, the process exits and names what was still running. A second signal exits at once. An uncaught exception takes the same path with a 5-second limit, because process state can no longer be trusted.

## Request defaults

Fastify ships with [no request, connection or handler timeout](https://fastify.dev/docs/latest/Reference/Server/). We set safe values: 120 seconds to receive a request and 30 seconds for a handler. An edge may raise them for one route, such as a stream or upload.

## Two kinds of setting

|                              | Structure                                                     | Deployment                             |
| ---------------------------- | ------------------------------------------------------------- | -------------------------------------- |
| Examples                     | Enabled plugins, chosen providers, hook order, field aliases  | URLs, pool sizes, secrets, log level   |
| Source                       | `app.config.json` in Git, read as data and never run (FND-21) | Environment variables or mounted files |
| Differs between environments | Never                                                         | Yes                                    |
| Changing it                  | Pull request and build                                        | Restart                                |

There are no named environments with their own behavior. `APP_ENV` is only a label for logs. This removes the "works in staging" class of fault (FND-07).

Values are applied in this order, and later ones win: plugin default, `app.config.json`, mounted file, environment variable.

## Validation

- Each plugin publishes a JSON Schema for its settings in its manifest (FND-10).
- All settings are checked before anything connects, and all errors appear together.
- An unknown setting is an error, with the closest valid name suggested.
- A plugin can read only its own settings.
- A fingerprint of the settings, without secrets, appears in health output. Two replicas with different fingerprints are easy to spot.
- Workspace preferences are data, not settings. They live in the database and change through actions.

## Secrets

A setting never holds a secret. It holds a reference such as `env:SMTP_PASSWORD` or `file:/run/secrets/smtp`.

- `env` and `file` are built in. Vault-style stores are drivers, and a driver's own credentials may use only `env` or `file`. That prevents a startup loop.
- The value arrives wrapped. Printing, logging or serializing it shows `[secret]`. Code must call `reveal()` to use it.
- File references are read again every 60 seconds. A plugin that subscribes can rotate without a restart. All others need one.
- A missing or empty secret stops startup. The error names the reference, never the value.

Secrets that users enter at runtime are record fields, not settings (TRU-01).

## Depends on

- FND-02: defines the three roles.
- FND-08: supplies the lock file that phase 3 checks.
- FND-10: supplies each plugin's settings schema.
- OPS-01: decides which schema versions a process accepts.
- BEH-03: provides job leases for a clean worker stop.
- OPS-04: sets readiness rules and shutdown limits.

## Affects

- Operations: health signals, exit reasons and rollout order.
- Trust: covers only runtime secrets, since deployment secrets are handled here.
- Developer experience: every startup error needs a code and a fix (DEV-01).
- Tenancy: outdated workspace databases fail per workspace, not per process.
