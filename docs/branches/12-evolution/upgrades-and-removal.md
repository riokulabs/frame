# Upgrades, deprecation and removal

No plugin or application should have to change everything on one day. Every breaking change therefore has a period in which the old and new ways both work.

## The bridge rule

A replacement ships in the last minor release of the current major, before the old way disappears (EVO-04). As a result:

- An application can move to the new way while still on the old major.
- One plugin release can support both majors.
- Major upgrades start only from that last minor release, called the bridge release.

Strapi 5 is an example of a major version that changed several surfaces at once. According to its [breaking-change list](https://docs.strapi.io/cms/migration/v4-to-v5/breaking-changes), the API response shape changed, with a [compatibility header](https://docs.strapi.io/cms/migration/v4-to-v5/breaking-changes/new-response-format) for the transition but no codemod. The main data service was replaced and the shared plugin helper package was removed, both with partial codemods.

## Deprecation periods

| Surface                                   | Deprecated in | Still works in | Removed in |
| ----------------------------------------- | ------------- | -------------- | ---------- |
| `sdk` code with a codemod                 | 1.x           | Rest of 1.x    | 2.0        |
| `sdk` code without a codemod              | 1.x           | All of 2.x     | 3.0        |
| Capability contracts and extension points | 1.x           | All of 2.x     | 3.0        |
| Edges, events, client                     | 1.x           | All of 2.x     | 3.0        |

Wire formats and contracts get longer because other people own the code that uses them (EVO-05). Majors are at least 12 months apart, so the longer period is never under a year. That matches the [12-month minimum Shopify gives each API version](https://shopify.dev/docs/api/usage/versioning).

We do not copy one Shopify rule. Calls to a retired version [are answered by the oldest version still available](https://shopify.dev/docs/api/usage/versioning). That can change results without notice. Our edges return an error that names the replacement.

Each deprecation has an ID, a replacement and a removal version. It appears in types, once per process in logs, in `fw doctor`, and in an API response header. A counter by plugin and token shows who still uses it.

## The upgrade tool

Every breaking change needs an entry before it can merge (EVO-06). An entry has an ID, a way to detect the old use, and either a codemod or written steps that a person or agent can follow.

`fw upgrade` works in this order:

1. **Check.** Report platform versions, plugins without a compatible release, experiments in use and unfinished data upgrades. Change nothing.
2. **Update packages** to the target version.
3. **Run codemods** and rewrite schema files and settings.
4. **Generate** the migration and new types.
5. **Report** what remains, with file, line and entry ID.

Each step is a separate commit. The tool refuses to run on uncommitted work.

## Data upgrades

Data changes follow expand, copy, contract (OPS-01):

- The new release adds the new structure and writes both.
- A journaled job copies old rows in small batches. It can stop and resume.
- The contract step stays blocked until every workspace database reports that copying is complete.
- The old code can run until the contract step. After it, going back means restoring a backup.

## When a plugin has no compatible release

In order of preference:

1. Stay on the bridge release while it is supported.
2. Turn the plugin off. Its data is retained.
3. Fork it (FND-16). [S-065](../../specs/S-065-a-fork-takes-over-from-a-plugin.md) says how a fork takes over. The upgrade tool runs on plugin source too.
4. Force the range in `app.config.json`, with a reason. Startup and support output then show the plugin as untested.

A range that excludes the running contract is an error. A version newer than the plugin's tested maximum is only a warning, because minor versions do not break.

## Removing a plugin

Removing it from the configuration never deletes data (EVO-08). [S-023.3](../../specs/S-023-plan-a-migration.md) decides what a migration does then. Without this rule, comparing schemas would produce `DROP TABLE`, because the plugin's collections are missing from the new IR.

| Item                                            | After removal                                   | After purge                      |
| ----------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| Its tables, and its fields on other collections | Kept and hidden from every API                  | Dropped in a contract migration  |
| Foreign keys from its tables                    | Removed, so they cannot block deletes elsewhere | Gone                             |
| Role grants                                     | Kept, inactive, shown as such                   | Deleted                          |
| Access rule that uses its field                 | Denies access                                   | Must be edited first             |
| Saved view or automation                        | Marked broken and paused                        | Must be edited first             |
| Pending jobs and timers                         | Parked for 30 days, then discarded and logged   | Deleted                          |
| Files                                           | Kept                                            | Deleted by a job                 |
| Commit records                                  | Kept                                            | Kept until normal retention ends |

- A description of retained items stays in `schema/retained.json` in Git. The migration check counts these items as expected.
- **Workspace export, workspace deletion and personal-data erasure still cover retained tables.** The description keeps the fields that mark personal data. Hidden data must not escape a deletion request.
- A field rename never appears here. It changes only the name in the model, and the physical column stays.
- Enabling the plugin again continues from the stored schema version and runs any missing data upgrades.
- `fw plugin purge` is planned ([S-023](../../specs/S-023-plan-a-migration.md) leaves it out). It lists tables, row counts and broken references, and needs explicit confirmation.
- `fw doctor` lists retained data and its age, so it is not forgotten.

## Depends on

- EVO-02: defines what needs a deprecation.
- FND-14: turns updates and removal into ordinary schema differences.
- FND-15: makes removal a reviewed deploy.
- OPS-01: runs copy and contract steps.
- DAT-05: keeps references valid while data is hidden.
- DAT-27: compares schemas by ID.

## Affects

- Data: the differ must know retained items.
- Authorization: a rule with a missing field must deny.
- Behavior: jobs need a parked state.
- Trust: erasure and export must read the retained list.
- Developer experience: `fw upgrade`, `fw doctor` and the entry format.
