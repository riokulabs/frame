# ADR 0010: Whoever writes an app installs one package, and names follow one pattern

Status: accepted, 2026-12-24

Register ID: FND-17, EVO-02, EVO-03 (new wording, all stay Recommended)

Replaces: "ES modules only; plugins import just the SDK and contract packages", "Only listed surfaces are public; table names and core packages are not" and "Core packages share one version; each capability contract has its own"

## What made us decide

Nothing is on npm yet, and a name there is for ever. The plan had a package each for the SDK, the tests, the command and `createApp`, beside more than a dozen for the core. So a person would have to know which one to install, and could end up with two versions of them in one app.

The start of an empty app also loads more than 800 files. That takes over 0.6 s on a busy computer, and Node.js alone needs 0.04 s.

The owner of the project decided on the names and on how the package is built.

## Options

| Option                                                 | What it costs                                                                                                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every package on npm by itself, as NestJS does it      | Each part of the core becomes a promise, and versions can be mixed                                                                                    |
| A small package for plugins beside the one for apps    | Plugins would install less. But two versions of it can meet in one app, and everybody has to know which one to import from                            |
| One package, with everything in one single file        | The fastest start, by 0.01 s. In an error, all parts of the framework look like one                                                                   |
| **One package, with one file for each part inside it** | A step that bundles, and a tool for it. A plugin brings along all of the framework as a peer, about 1.5 MB to download, which the app has in any case |

## Decision

**FND-17:** ES modules only. Plugins import just `@riokulabs/frame` and contract packages.

**EVO-02:** only the listed addresses of a package are public. What is packed inside it and the names of tables are not.

**EVO-03:** the framework is one package with one version. Each capability contract has its own.

### What is on npm

| Package                        | What it is                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `@riokulabs/frame`             | Everything to write, run and test an app: `route`, `createApp`, the command, and the address `@riokulabs/frame/testing` |
| `@riokulabs/frame-rest`        | Ready-made routes for the schema                                                                                        |
| `@riokulabs/frame-auth-better` | Signing in, on Better Auth                                                                                              |
| `@riokulabs/create-frame`      | Makes a new app: `npm create @riokulabs/frame`                                                                          |

- **A plugin names `@riokulabs/frame` as a peer dependency.** So it uses the one that the app has, and there are never two.
- **The core is never on npm by itself.** In the repository its packages keep their borders and the scope `@unpublished`, which nobody outside sees. If somebody needs one part alone, it gets an address such as `@riokulabs/frame/data`. That is a decision of its own, and nothing is renamed for it.

### How names are made

`@riokulabs/<product>-<topic>-<provider>`, from large to small:

1. **The topic is the word from the code.** What is `files` in a function is `frame-files-…` on npm.
2. **What fills a topic in one of several ways stands behind it,** also as long as there is only one: `frame-auth-better`, not `frame-auth`. When the second one comes, nothing has to be renamed.
3. **The folder is the name:** `packages/plugins/files-s3` is `@riokulabs/frame-files-s3`.
4. **Not in a name:** `core`, `utils`, `common`, `helpers`, `plugin`, a version, `beta`. What is experimental says so in its version, and at the address `/experimental` (EVO-10).
5. **Each name on npm stands in one list in the repository.** A new one is reviewed. One that was given up is never used again.
6. **What is stored never holds the brand.** The key of a plugin in its manifest, in tables and in events is `files-s3`. So a new name never touches data.
7. **Packages of others** are called `rioku-frame-<name>` or `@acme/rioku-frame-<name>`, with the keyword `rioku-frame-plugin`. Only `@riokulabs/` is ours.

### How it is built

- **One file for each package of the core,** such as `data.js`. They find each other by names that hold only inside the package, so nobody can import them from outside.
- **Only Kysely is packed in,** because only the core's `database` uses it and nobody sees it. The drivers of the databases stay normal dependencies: a security fix of one reaches an app without a release of ours, and only the one in use is loaded.
- **Nothing is shortened,** and source maps come along, as well as our TypeScript. So an error names the real file and line, and "go to definition" opens the source.
- **The command turns source maps on.** `createApp` does not, because the switch holds for a whole process that may belong to somebody else. There, `node --enable-source-maps` does it.
- **No package needs an install script.**

## What this affects

Directly, and each still holds:

- **FND-18** (the core is 12 packages in one repository): that is about the repository. It stays as it is.
- **TRU-13** (plugin interfaces stay message-safe): a plugin still gets only what the public address gives.
- **EVO-04** (a replacement in a bridge release first): with one package there is one release to bridge.
- **EVO-07** (old contract tests against new code): contracts keep their own version.
- **EVO-10** (experiments need opt-in by name): the name is that of the address or the feature, not that of the package.
- **EVO-11** (at most one major yearly): there is one version to count.

**RFCs** write `@scope/sdk`, `@scope/testing` and `@scope/auth-better`. These stand for `@riokulabs/frame`, `@riokulabs/frame/testing` and `@riokulabs/frame-auth-better`, as the index of the RFCs says.

**Open when this is merged:**

- The rename itself, the build, and a test that installs the packed packages in an empty folder. Until then, everything has the scope `@unpublished`.
- `branches/01-foundation/core-packages.md`, `branches/12-evolution/contracts-and-versions.md`, `branches/13-developer-experience/testing-plugins-and-import.md` and S-105 name the old packages. They get the new words in changes of their own.

**Tried:** the start with one file for each package, 0.25 s. An error, and "go to definition" with TypeScript 5.9, 6.0 and 7.0, in a package that was laid out as installed. **Not tried:** a real installation with npm, and whether `npm create @riokulabs/frame` finds `@riokulabs/create-frame`.

## What would change our mind

- The test that installs the packages fails for a reason that lies in the one package, and not in how it is built.
- People who only call an app from outside have to install the whole framework for its client. Then the client gets a package of its own.
