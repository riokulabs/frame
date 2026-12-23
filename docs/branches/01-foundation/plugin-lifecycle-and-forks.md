# Plugin resolution and lifecycle

Which plugins run, and which one supplies each capability, is decided at build time and committed to Git. Startup only checks that decision.

## Manifest

Authors write `definePlugin`. The build turns it into `plugin.manifest.json` inside the published package. Tools and agents read that file without running plugin code (FND-10).

| Field                    | Meaning                                                                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| key                      | Short permanent namespace, such as `drafts`. Owns tables, actions and settings                                                                                                        |
| `name`, `version`        | npm package and its version                                                                                                                                                           |
| provides                 | Capability and the exact contract version met. May list two majors                                                                                                                    |
| `requires`, `optional`   | Capability and accepted range                                                                                                                                                         |
| adopts                   | In a fork: the original package and versions whose data it takes over                                                                                                                 |
| `schema`, `extends`      | Own collections, and fields added to others                                                                                                                                           |
| `hooks`, `contributes`   | Hooks and entries for other extension points                                                                                                                                          |
| actions                  | What it can do. Each action brings its own permission                                                                                                                                 |
| settings                 | JSON Schema for its configuration                                                                                                                                                     |
| admin                    | Ready-built UI files with hash and size, slots, `ui.sdk` range and called hosts (EXP-04)                                                                                              |
| dataUpgrades             | Named data steps and the schema versions they start from                                                                                                                              |
| uses                     | Outside hosts, secrets by name, raw SQL, system context, access attributes supplied, native modules, personal data kept outside collections. Checked, but no sandbox (FND-05, TRU-09) |
| telemetry                | Log fields and metrics it emits, so undeclared ones can be dropped                                                                                                                    |
| guidance                 | Notes for AI agents, used only from locked packages                                                                                                                                   |

One more field, runsAs, names the plugin’s system role and its grants. Its hooks, subscriptions and jobs run with that role (FND-20). The tool shows the grants when the plugin is added, and again when an update widens them. The list of subscriptions is in subscribes. The prefix of a capability names the owner of the contract, not its provider. `core.auth` is defined by the core and supplied by a plugin (IDN-03).

## Resolution

The resolver (`fw resolve` here) runs these steps and writes `plugins.lock.json` (FND-08):

1. Read the enabled plugins and explicit choices in `app.config.json`.
2. Read their manifests. Two enabled plugins with the same `key` are an error.
3. List the providers of each capability.
4. Pick one. An explicit choice wins, and a single provider needs no choice. Several without a choice is an error (FND-09).
5. Collect every range that asks for the capability. The chosen version must satisfy all of them.
6. For `optional`, absent is fine. Present but out of range is an error, because silently ignoring it hides a fault.
7. Sort plugins so that providers come before users. A cycle is an error that prints the path.
8. Break ties by `key`, so the result is always the same.
9. Order hooks and write the lock file, including the whole manifest of each plugin.

The package manager has already chosen package versions, so no search or backtracking is needed. Nothing is installed automatically. A missing capability is an error that lists known providers.

At run time a plugin works through a context that holds only what it declared: capabilities, its own settings and secrets, scoped data, a logger and a guarded HTTP client. Asking for anything else fails with a code that names the missing manifest line. Raw SQL and system context are separate entries, because both can step outside normal access rules.

## Lifecycle

| State     | How it is reached                                     | Code runs          | Data         |
| --------- | ----------------------------------------------------- | ------------------ | ------------ |
| Installed | Package added                                         | No                 | None         |
| Enabled   | Listed in configuration, resolved, migrated, deployed | Yes                | Live         |
| Active    | Turned on for one workspace                           | Yes, visible there | Live         |
| Retained  | Removed from configuration                            | No                 | Kept, hidden |
| Purged    | Explicit command and migration                        | No                 | Gone         |

- Enabling is a deploy, never a button in production (FND-15). Production does not change schema (DAT-03), and every replica must match.
- Workspace activation is data. It hides actions, screens and fields and stops new work for that workspace. The tables exist for everyone, because workspaces share them.
- `fw plugin disable` first reports what will stop: dependent plugins, pending jobs, roles, saved views and rules.
- Evolution defines what happens to retained data (EVO-08).

## Migrations

Plugins ship schema files and data upgrades, not SQL (FND-14). The application combines all schema into one IR, compares it with the last committed one and generates a single migration history.

Each migration file is named with UTC time and a slug, and records the hash of the schema it starts from. One pending migration is sealed before merge (DEV-06).

This gives one ordered history to review and replay. It also means that a plugin update, a fork and a removal are all ordinary differences between two IR versions. Data upgrades run as journaled steps (OPS-01) and must be safe to repeat.

## Forks

Choose the smallest change that works:

1. **Configure** the plugin.
2. **Extend** it from another plugin.
3. **Replace** its capability with a different provider.
4. **Fork** it. With drafts, for example, the fork covers screens, policy and workflow. Layer storage stays in the core.

A fork uses a new package name but keeps the original `key`, and declares `adopts` (FND-16). Action names, field names, permissions and tables therefore stay the same. Only one of the two can be enabled. When the fork takes over:

1. The contract tests must pass at the version it claims.
2. The tool compares the original's schema with the fork's. IDs that match are taken over in place, with no copying.
3. Anything the fork lacks becomes retained, not dropped.
4. Grants, saved views and pending jobs carry on, because their IDs have not changed.

An unrelated plugin that happens to use the same `key` has no `adopts` entry, so it is refused. Going back works the same way while the original can read the data. New data that only the fork understands becomes retained.

A fork may not add methods to `content.drafts`. It publishes extras under its own capability, such as `acme.drafts-plus`. Core packages cannot be replaced this way.

## Depends on

- FND-04: defines capabilities and contract tests.
- DAT-05: gives forks stable IDs to match.
- DAT-03: rules out enabling plugins in production.
- OPS-01: runs the migration and data upgrades.
- DEV-06: defines the pending migration.
- TRU-09: defines the declared-access part of the manifest.

## Affects

- Data: the compiler must merge schema from many plugins and record owners.
- Evolution: compatibility checks read the manifest and lock file.
- Experience: the admin shows plugins but cannot enable them. It can activate them per workspace.
- Tenancy: stores workspace activation.
