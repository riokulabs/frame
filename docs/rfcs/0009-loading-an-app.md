# RFC 9: Loading an app

Status: draft

Stories: S-011.1 to S-011.5

Decisions used: FND-05, FND-07, FND-10, FND-11, FND-17, FND-18, CON-16, DEV-01

Decisions added or changed: none

## Summary

An app is loaded in four steps: read its configuration, resolve it (RFC 8), check the keys of its plugins, load their code. A step
begins only when the one before it has no problem, and each step reports all its problems at once. The result is a complete
app or a list of problems, never a part of an app.

The configuration is a JSON file. It is read and never run, for the same reason as schema files (RFC 1).

## Example

`app.config.json`, in the app's folder:

```json
{
  "$schema": "./node_modules/@scope/sdk/app.config.schema.json",
  "app": "helpdesk",
  "plugins": ["mail-a", "mail-b", "survey"],
  "providers": { "comm.notify": "mail-b" }
}
```

The manifest of `survey` says where its code is:

```json
{ "format": 1, "key": "survey", "module": "./dist/index.js", "requires": { "comm.notify": "^1.0" } }
```

`loadApp` gives the app, and `contextOf("survey").use("comm.notify")` reaches `mail-b`. With `provider` written for `providers`, no
plugin code has run, and the developer reads:

```
error app.invalid_config
  "provider" is not a setting of an app.
  Where: app.config.json: provider
  Fix: write "providers", or take it out.
```

## Rules

### Reading the configuration

1. The configuration is the file `app.config.json` in the app's folder. It is read as text and never run.
2. A file that is absent, cannot be opened, is not UTF-8 or is not JSON gives `app.config_not_loaded`.
3. For text that is not JSON, the error names the line and the column, and shows nothing of the text.
4. The file holds an object with `app`, `plugins`, `providers` and `$schema`. `app` and `plugins` are required. `$schema` is a text and has no effect.
5. `app` is a text of 1 to 100 characters. `plugins` is a list of package names. `providers` is an object whose values are package names.
6. A package name has at most 214 characters and matches `^(@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$`. The name of a module that Node.js
   brings itself is none (`isBuiltin` of `node:module`).
7. Each break of rules 4 to 6 gives one `app.invalid_config`: an unknown name, a missing one, a value of the wrong kind.
8. A name that stands twice in one object gives `app.invalid_config`, because only one of the two would count.
9. An unknown name that differs from a known one by one or two letters gets that one as a suggestion.
10. The error names the place, such as `plugins[2]`, and the kind that is expected. It never shows the value, which may hold a token.

### Checking the keys

11. After resolving, each enabled plugin needs a `key` in its manifest: a text that matches `^[a-z][a-z0-9-]*$` with at most 20 characters. Otherwise it gets
    `plugin.invalid_manifest`.
12. The keys `sys`, `core` and `app` belong to the framework, and give the same.
13. A key that several enabled plugins have gives one `plugin.duplicate_key`, which names all of them.

### Loading the code

14. The manifest names the plugin's code under `module`: a path that starts with `./`, stays inside the plugin's folder and ends in `.js`, `.mjs` or `.ts`. Anything else
    gives `plugin.invalid_manifest`, before any code runs.
15. The code is loaded from the folder in which the manifest was read, by that path. Neither `exports` nor another installed copy counts.
16. The code of each enabled plugin is loaded, also of one that provides something and was not chosen. No other plugin's code is loaded.
17. Plugins are loaded one after another, in the order of their package names.
18. A plugin has 10 seconds. One that needs longer gives `plugin.load_failed`, also when it finished in the end.
19. After a problem, the next plugin is still loaded, so that one run names every plugin that fails.
20. The code gives its plugin as the default export: a plain object, as in RFC 8 rule 50. A missing file, an error while loading, or another default export gives
    `plugin.load_failed`.
21. A package that is published as TypeScript only gives the same code, and the fix says that its author has to publish JavaScript.

### Comparing code and manifest

22. `key`, `provides` and `requires` of the code equal those of the manifest: the same names with the same values. One that is absent equals an empty one. A difference
    gives `plugin.manifest_mismatch`.
23. A capability in `services` that the manifest does not provide gives `plugin.manifest_mismatch`.
24. A capability that the manifest provides and `services` lacks gives `plugin.invalid_manifest`, whether or not the plugin was chosen for it.
25. A field of the code that this version does not know gives `plugin.manifest_mismatch`. It would otherwise have no effect, and nobody would hear of it.
26. One run reports all problems of rules 14 to 25.

### The result

27. The order of `plugins` changes neither the app nor the list of problems.
28. With any problem there is no app. Whoever asked for it ends the process, because code that was loaded may still be running.
29. Every text that comes from a manifest, from a plugin's code or from its error is shown as in RFC 8 rules 38 to 40.
30. The text of a plugin's own error stands behind `<plugin> says:`, so nobody takes it for ours.
31. No text of a problem may go into a reply to a request.

### Where it lives

32. The types are in `contracts`, and so are the reader of JSON that finds names written twice, and the function of rule 29. `readConfig`, `checkKeys`, `loadPlugins` and
    `loadApp` are in `kernel`.

## Tables and types

No tables. In `contracts`:

```ts
export interface AppConfig extends AppPlugins {
  app: string;
}
// RFC 8, with the folder added:
export type ManifestRead =
  | { ok: true; content: unknown; folder: string }
  | { ok: false; reason: "package_not_found" | "no_manifest" | "not_json" };

export type LoadCode =
  | "app.config_not_loaded" | "app.invalid_config" | "plugin.duplicate_key" | "plugin.invalid_manifest"
  | "plugin.load_failed" | "plugin.manifest_mismatch";
export interface LoadProblem {
  code: LoadCode;
  plugins: string[];                         // package names, none for the configuration
  message: string;
  where: string[];
  fix: string;
}
export interface LoadedApp {
  config: AppConfig;
  resolution: Resolution;
  plugins: { name: string; key: string; folder: string }[];
  contextOf(plugin: string): PluginContext;
}
```

In `kernel`:

```ts
export function loadApp(appFolder: string): Promise<
  { ok: true; app: LoadedApp } | { ok: false; problems: (LoadProblem | ResolveProblem)[] }>;
```

The manifest gets two fields that this RFC reads: `key` and `module`. The definition of a plugin in code gets `key`, `provides`, `requires` and `services`.

## Errors

| Code | When | `where` | `fix` |
| --- | --- | --- | --- |
| `app.config_not_loaded` | Rule 2 | `app.config.json`, with line and column if it is not JSON | Create the file, or repair it at that place |
| `app.invalid_config` | Rules 7 and 8 | `app.config.json: <place>` | What is expected there, or the suggestion |
| `plugin.invalid_manifest` | Rules 11, 12, 14 and 24 | `<plugin>: key`, `<plugin>: module` or `<plugin>: provides["<name>"]` | Tell the plugin's author; for rule 24 the service is missing |
| `plugin.duplicate_key` | Rule 13 | `<plugin>: key`, for each | Disable all but one |
| `plugin.load_failed` | Rules 18, 20 and 21 | `<plugin>: <path of its module>` | By reason: not finished in time, file missing, no plugin in it, TypeScript only, or its own error |
| `plugin.manifest_mismatch` | Rules 22, 23 and 25 | `<plugin>: <field>`, with the name inside it | The author has to build the manifest again. Both values are shown |

The codes of RFC 8 come from resolving, unchanged.

## Security and tenancy

- **Who may do this:** whoever can change the app's files, with the rights of whoever starts it. No request reaches it.
- **A stranger's app:** reading and resolving it runs no code at all. Loading it runs the code of its plugins.
- **Plugins are trusted code** (FND-05). Once loaded, one can do all that the process can, and change what others use. One plugin can also load another itself,
  which FND-17 forbids to authors and nothing here prevents.
- **The 10 seconds do not stop code** that never pauses: nothing else in the process runs then, this limit included.
- **Secrets:** no value of the configuration is shown. A plugin's own error may hold one, so it is marked, and stays with whoever starts the app.
- **Changed code:** nobody notices that a plugin's code changed after its manifest was read, until there is a lock file.
- **Repeat, retry, two at once:** each process loads its app once. Loading writes nothing, so a crash halfway leaves nothing behind.

## What we did not choose, and why

| Alternative | Why not |
| --- | --- |
| `app.config.ts` | It is what developers know, with comments and types. But reading it runs it: a stranger's app, a plugin loaded before the checks, a wait without an end, a password in an error. Each needs a guard, and one case has none |
| Finding the code through `exports` | Node.js offers this only from the place of the caller or with the rules of `require`. Tried: a package with only an `import` entry is not found, and with two copies the wrong one can be taken |
| Loading all plugins at the same time | Faster when files are slow to read. But one plugin that computes for 11 seconds makes the others look late as well |
| Stopping at the first plugin that fails | One run for each fault |
| Letting unknown fields pass | A plugin with a hook would load in a version without hooks, and its hook would never run |

## Left out

- Settings of plugins and secrets, the prefix of events, and values from outside. Until they are designed, their names are unknown (rule 7).
- The lock file, `start` and `stop`, their order, and when an app is ready.
- How a plugin's manifest is built from its code. Until then it is written by hand, and rule 22 finds a mistake.
- Loading again after a change. The process starts anew.

## How to test it

Small packages in a temporary folder. Each writes a file when it is loaded, so a test sees whether its code ran.

| Criteria | Rules | Test |
| --- | --- | --- |
| S-011.1 | 1 to 10 | One file for each kind of mistake, one with three. A token in a plugin's name, and in a file that is not JSON: it stands in no text of the result |
| S-011.2 | 11 to 16 | For a wrong configuration, an app that does not resolve, a bad key and a bad `module`: no file was written. Two copies of `mail-a`: the one whose manifest was read. A path with `..` |
| S-011.3 | 17 to 21, 27, 28 | The limit is a value that the test sets to 50 ms. One that never finishes, one that computes too long, and the next one: only the first two are named. Two that throw |
| S-011.4 | 22 to 26 | Each field different, only in the code, only in the manifest |
| S-011.5 | 29, 30 | A key, a service name and an error, each with a line break, an escape character and U+200B |

A test with 50 plugins has to show how long an app takes to load (Q-FND-6). It is no part of `check`.

## Changes

None.
