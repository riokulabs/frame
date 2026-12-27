# ADR 0010: Whoever writes an app installs one package, and names follow one pattern

Status: accepted, 2026-12-24

Register ID: FND-17, EVO-02, EVO-03 (new wording, all stay Recommended)

Replaces: "ES modules only; plugins import just the SDK and contract packages", "Only listed surfaces are public; table names and core packages are not" and "Core packages share one version; each capability contract has its own"

## What made us decide

Nothing is on npm yet, and a name there is for ever. The plan had a package each for the SDK, the tests, the command and `createApp`, beside more than a dozen for the core. So a person would have to know which one to install, and could end up with two versions of them in one app.

The start of an empty app also loads more than 800 files. That takes over 0.6 s on a busy computer, and Node.js alone needs 0.04 s.

The owner of the project decided on the names, on how the package is built, and that all packages are released together.

## Options

| Option                                                 | What it costs                                                                                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every package on npm by itself, as NestJS does it      | Each part of the core becomes a promise, and versions can be mixed                                                                                                                    |
| A small package for plugins beside the one for apps    | Plugins would install less. But two versions of it can meet in one app, and everybody has to know which one to import from                                                            |
| One package, with everything in one single file        | The fastest start, by 0.01 s. In an error, all parts of the framework look like one                                                                                                   |
| **One package, with one file for each part inside it** | A step that bundles, a tool for it, and a watch over what is packed in. A plugin brings along all of the framework as a peer, about 1.5 MB to download, which the app has in any case |

## Decision

**FND-17:** ES modules only. Plugins import just the addresses of `@riokulabs/frame` that are meant for them, and contracts of others.

**EVO-02:** only the listed addresses of a package are public. What is packed inside it and the names of tables are not.

**EVO-03:** all packages of ours share one version and are released together, also those without a change. Each capability contract has its own.

### What is on npm

| Package                        | What it is                                                       |
| ------------------------------ | ---------------------------------------------------------------- |
| `@riokulabs/frame`             | Everything to write, run and test an app, at the addresses below |
| `@riokulabs/frame-rest`        | Ready-made routes for the schema                                 |
| `@riokulabs/frame-auth-better` | Signing in, on Better Auth                                       |
| `@riokulabs/create-frame`      | Makes a new app: `npm create @riokulabs/frame`                   |

### The addresses, and who imports them

| Address                                 | What is there                                                                                               | Who                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@riokulabs/frame`                      | What code is written with: `route`, `defineAction`, `definePlugin`, the fields                              | Apps and plugins                                                                    |
| `@riokulabs/frame/app`                  | `createApp`                                                                                                 | A program that runs an app inside itself. Never a plugin, and no code inside an app |
| `@riokulabs/frame/capabilities/<topic>` | The contract of one capability of ours, such as `files`: its name, its version and types, and no other code | Apps and plugins, whether they use it or fill it                                    |
| `@riokulabs/frame/testing`              | The app for tests, and what comes with it                                                                   | Tests alone, also those of a plugin                                                 |

So a plugin still reaches the core only through what it is given (TRU-13). The import check of the repository knows the addresses and refuses `/app` and `/testing` in a plugin. For plugins of others it is a rule in the guide, as before: plugins run as trusted code (FND-05), and no check stops a hostile one.

- **Contracts of ours are never a package of their own.** Each keeps its own version, whatever the version of the package is (EVO-01). What the core itself needs, such as `core.auth`, stands at the main address, as today. In the repository, contracts stay in `packages/capabilities/`. So `frame-files` is free for a plugin, and never means a contract.
- **A contract of somebody else** is a package of types that ends in `-contract`, such as `@acme/rioku-frame-chat-contract`.
- **An address that was once published stays for good.** If a part moves to a package of its own, the old address passes it on. So a client for web pages can begin as `@riokulabs/frame/client` and get smaller later, and no import breaks.
- **A plugin names `@riokulabs/frame` as a peer dependency.** So it uses the one that the app has, and there are never two.
- **The core is never on npm by itself.** In the repository its packages keep their borders and the scope `@unpublished`, which nobody outside sees. If somebody needs one part alone, it gets an address such as `@riokulabs/frame/data`. That is a decision of its own, and nothing is renamed for it.

### How names are made

`@riokulabs/<product>-<topic>-<provider>`, from large to small:

1. **The topic is the word from the code.** What is `files` in a function is `frame-files-…` on npm.
2. **What fills a topic in one of several ways stands behind it,** also as long as there is only one: `frame-auth-better`, not `frame-auth`. When the second one comes, nothing has to be renamed.
3. **What opens the app through a protocol has the protocol as its topic:** `frame-rest`, later `frame-mcp` and `frame-graphql`. In the code these are edges, but nobody looks for that word.
4. **One package fills one topic.** A plugin for Redis that keeps a cache and one that holds locks are `frame-cache-redis` and `frame-lock-redis`. What both need is packed into both.
5. **The folder is the name:** `packages/plugins/files-s3` is `@riokulabs/frame-files-s3`. So the folder `edge-rest` becomes `rest`, which is the key of that plugin already.
6. **Not in a name:** `core`, `utils`, `common`, `helpers`, `plugin`, a version, `beta`. A release for trying out says so in its version, such as `-alpha`, and that holds for all packages at once.
   - **An experiment within a finished release** has the version of all others, so it says so elsewhere (EVO-10). A part of `@riokulabs/frame` stands at the address `/experimental`. A whole package says it in its manifest and in the first sentence on npm, and an app does not start with it until its configuration names it under `experimental`.
7. **Each name on npm stands in one list in the repository.** A new one is reviewed. One that was given up is never used again.
8. **What is stored never holds the brand.** The key of a plugin in its manifest, in tables and in events is `files-s3`. So a new name never touches data.
9. **Packages of others** are called `rioku-frame-<name>` or `@acme/rioku-frame-<name>`, with the keyword `rioku-frame-plugin`. Only `@riokulabs/` is ours. The list of names and the guides say so where people copy a command: `npm create frame`, without the scope, runs a package of somebody else.

`@riokulabs/create-frame` is the one exception to the pattern: npm asks for this form.

### How it is built

- **One file for each package of the core,** such as `data.js`. They find each other by names that hold only inside the package, so nobody can import them from outside.
- **Only Kysely is packed in.** It is 255 of the files that load at the start, only the core's `database` uses it, and nobody sees it.
- **The drivers of the databases stay normal dependencies.** A security fix of one reaches an app without a release of ours.
- **Nothing is shortened,** and source maps come along, as well as our TypeScript. So an error names the real file and line, and "go to definition" opens the source.
- **The command turns source maps on.** `createApp` does not, because the switch holds for a whole process that may belong to somebody else. There, `node --enable-source-maps` does it.
- **No package needs an install script.**
- **What is in a package stands in a list,** and the build compares it with the real one. No tests, no `.env`, no path of the computer that built it, and no import of `@unpublished/` in a packed file: somebody else could publish that name.

### Who watches over Kysely

Packed in, it is out of sight: `npm audit` in an app does not find it, and an `overrides` there changes nothing. It writes our SQL, and had four advisories of high severity from March to May 2026, all about SQL injection. So the duty is ours:

1. **Once a day, and before each release, CI compares what is packed in with the published advisories,** in every package of ours. Something found makes the run fail and opens a task that is marked urgent. It names only what is public already.
2. **The maintainers look whether it reaches us.** If it does, or if that is not certain, there is a release with the repaired version, handled like a hole of our own (TRU-14).
3. **With it goes an advisory for `@riokulabs/frame` itself.** Then `npm audit` and GitHub warn everybody who has the old one.
4. **Each release names the packed version** in its bill of materials (SBOM).

No first release goes out before 1 works. If we cannot keep this up, Kysely becomes a normal dependency again. That needs no change in any app, and costs time at each start.

## What this affects

Directly, and each still holds:

- **FND-18** (the core is 12 packages in one repository): that is about the repository. It stays as it is.
- **TRU-13** (plugin interfaces stay message-safe): what a plugin may import has no way to a second app or to the core.
- **ADR 2** (where code lives): its table stays, because the packages in the repository stay. Outside, its rule 3 (`testing` is for tests alone) holds for the address, and `testing` is no longer a line of its own under `devDependencies`.
- **ADR 8** (the app is a handler): `createApp` has an address of its own in place of a package, for the same reason.
- **EVO-04** (a replacement in a bridge release first): with one version there is one release to bridge.
- **EVO-07** (old contract tests against new code): contracts keep their own version.
- **EVO-10** (experiments need opt-in by name): the name is that of the address or the feature, not that of the package.
- **EVO-11** (at most one major yearly): there is one version to count.

**RFCs** write `@scope/sdk`, `@scope/testing` and `@scope/auth-better`. These stand for `@riokulabs/frame`, `@riokulabs/frame/testing` and `@riokulabs/frame-auth-better`, as the index of the RFCs says.

**Open when this is merged:**

- Both drivers are always loaded today. Only the one in use should be.
- The daily check of what is packed in.
- The rename itself, the build, and a test that installs the packed packages in an empty folder. Until then, everything has the scope `@unpublished`.
- `branches/01-foundation/core-packages.md`, `branches/12-evolution/contracts-and-versions.md`, `branches/13-developer-experience/testing-plugins-and-import.md` and S-105 name the old packages, and the second one gives each plugin of ours a version of its own. They get the new words in changes of their own.

**Tried:** the start with one file for each package, 0.25 s. An error, and "go to definition" with TypeScript 5.9, 6.0 and 7.0, in a package that was laid out as installed. **Not tried:** a real installation with npm, and whether `npm create @riokulabs/frame` finds `@riokulabs/create-frame`.

## What would change our mind

- An advisory about Kysely that we notice later than the people who have an app.
- The test that installs the packages fails for a reason that lies in the one package, and not in how it is built.

Changed by [ADR 15](./0015-sending-is-a-package-of-its-own.md): one more package, `@riokulabs/frame-telemetry`, and one more address.
