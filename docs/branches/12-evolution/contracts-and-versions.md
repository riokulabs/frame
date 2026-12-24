# Public contracts and versions

Only the surfaces listed here are promised. Everything else can change in any release. A short list is what makes the promise affordable.

## What is public

| Surface                                                 | Versioned by                  | Breaking example                                |
| ------------------------------------------------------- | ----------------------------- | ----------------------------------------------- |
| What `@riokulabs/frame` exports at its listed addresses | Framework version             | Removing an export, narrowing an accepted type  |
| Capability contracts                                    | Each contract                 | Removing a method, changing what a result means |
| Extension points                                        | Each point                    | Moving a hook inside the transaction            |
| Plugin manifest and lock file                           | Format number                 | Renaming a field                                |
| Schema files                                            | Format number                 | Changing what a field type stores               |
| Edge conventions: URLs, filters, errors                 | Edge major, shown in the path | Changing the shape of a list response           |
| Event envelope                                          | Format number                 | Removing a field                                |
| An application's or plugin's actions and events         | Their owner                   | Renaming an output field                        |
| Error codes, settings, CLI commands and JSON output     | Framework version             | Reusing a code for another meaning              |
| Generic MCP tools                                       | Framework version             | Changing a tool's input                         |

**Not public:** core packages, which are packed inside `@riokulabs/frame`, the IR, table and column names, generated SQL, log text, human-readable messages, and anything under `/experimental`. Applications that need direct SQL should create their own views, and accept the upkeep.

## Two version lines, and plugins of others

1. **All packages of ours,** our plugins too. They share one version and are released together, also those without a change (EVO-03). They ask for exactly each other's version, and a mix is refused at startup.
2. **Contracts.** Each capability contract has its own version, a number inside the package and not that of the package. It can stay at 1.x across several framework majors (EVO-01).
3. **Plugins of others.** Each has its own version and declares contract ranges, never framework internals.

Backstage shows the cost of the alternative. Its policy needs [separate version-skew rules for app, plugin and library packages](https://backstage.io/docs/overview/versioning-policy/).

## Users and providers break differently

Adding a required method to a contract is harmless to plugins that call it, but it breaks plugins that supply it. [Backstage marks such changes as breaking for producers only](https://backstage.io/docs/overview/versioning-policy/). We handle it with exact provider versions:

- A user asks for a range, such as `^1.2`.
- A provider states the exact minor version it fully meets, such as `1.2.0`.
- A new method makes the contract `1.3.0`. The old provider stays valid at `1.2.0` for every user that asks for `^1.2`.
- Only a user that needs `^1.3` forces the provider to update. The resolver names both.

A provider may meet two majors at once, such as `1.6.0` and `2.0.0`. Users can then move one at a time.

## What counts as breaking

| Change                                           | Breaking?                                       |
| ------------------------------------------------ | ----------------------------------------------- |
| Add an optional input                            | No                                              |
| Add an output field                              | No. Readers must ignore fields they do not know |
| Add a value to an enum                           | Yes, unless the enum was declared open          |
| Make an input required, or tighten a limit       | Yes                                             |
| Change a default                                 | Yes, if results change                          |
| Change hook timing, order or retry behavior      | Yes                                             |
| Make an operation much slower                    | Treated as a bug, not a version change          |
| Correct behavior that contradicted the documents | No, but it is listed in the notes               |
| Security fix                                     | Allowed at any time, with an upgrade entry      |

Input and output differ on purpose. Servers reject unknown input (CON-03), while clients must accept unknown output. During a deploy, the server is therefore updated before its clients.

## Tests that enforce it

- **Old tests, new code.** The contract suite from every supported minor version runs against the new implementation (EVO-07). If an old test must be edited to pass, the change is breaking.
- **Surface report.** CI extracts exports, schemas, actions, settings and error codes into a committed file. A pull request shows exactly what changed and is blocked until the change is classified.
- **Application check.** The same comparison works on an application's own action catalog. It warns the owner when a rename would break API clients.

A contract starts at 0.x. It reaches 1.0 only after two real users and two providers, one of which may be a deliberate fork. This is a stricter form of the existing plan to keep contracts unstable until the test applications use them.

## Stored formats

Data outlives code, so these carry their own version number (EVO-12):

| Format                            | Reads                                                 | Writes                                   |
| --------------------------------- | ----------------------------------------------------- | ---------------------------------------- |
| Schema files, manifest, lock file | Current and previous format                           | Current. The upgrade tool rewrites files |
| Job payloads and timers           | Every version still in the queue                      | Current                                  |
| Events                            | Current and previous major, by conversion on delivery | Current                                  |
| Commit records                    | Every version ever written                            | Current                                  |
| Workspace archives                | Current and previous framework major                  | Current                                  |

- During a rolling deploy, an older worker may meet a newer job. It leaves the job unclaimed instead of failing it.
- An archive older than that is first imported into the older release and upgraded there.
- A process works with the current and the previous schema version, never further back (OPS-10).
- Commit records refer to field IDs (DAT-05), so renames do not affect old history. Converters for the lasting envelope are never deleted. The payload of values can be removed for erasure or retention, and readers must accept that.

## Depends on

- EVO-01: puts the promise on capabilities.
- FND-17, FND-18: define which packages exist and which are public.
- DAT-05: keeps history and rules valid after a rename.
- CON-03: sets strict input.

## Affects

- Connectivity: edges need their own major version and an alias period for renamed fields.
- Behavior: job claims must filter on payload version.
- Data: commit records need a format number from the first release.
- Developer experience: must publish the surface report and JSON CLI output.
