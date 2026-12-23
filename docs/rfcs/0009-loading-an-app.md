# RFC 9: Loading an app

Status: accepted

Stories: S-011.1 to S-011.5

Decisions used: FND-05, FND-07, FND-10, FND-11, FND-17, FND-18, CON-16, DEV-01

Decisions added or changed: FND-21 ([ADR 1](../decisions/adr/0001-app-configuration-is-json.md))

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

1. The configuration is the file `app.config.json` in the app's folder.
2. It is read as text and never run (FND-21).
3. A file that is absent, cannot be opened, is not UTF-8 or is not JSON gives `app.config_not_loaded`. The error names the file and the reason.
4. For text that is not JSON, the error also names the line and the column. It shows nothing of the text, so the message of `JSON.parse` is not passed on.
5. The file holds an object. Its names are `app`, `plugins`, `providers` and `$schema`, and no others.
6. `app` and `plugins` are required.
7. `app` is a text of 1 to 100 characters.
8. `plugins` is a list of package names. It may be empty.
9. `providers` is an object whose values are package names.
10. `$schema` is a text and has no effect.
11. A package name has at most 214 characters and matches `^(@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$`. The name of a module that Node.js
    brings itself is none (`isBuiltin` of `node:module`).
12. No object in the file, at any depth, has the name `__proto__`, `constructor` or `prototype`.
13. No name stands twice in one object, at any depth. Names are compared after escapes such as `\u0061` are read.
14. Each break of rules 5 to 13 gives one `app.invalid_config`, and one run reports all of them.
15. An unknown name that differs from a known one by one or two letters gets that one as a suggestion.
16. The error names the place, such as `plugins[2]`, and what is expected there. It never shows a value, which may hold a token.

### Checking the keys

17. After resolving, each enabled plugin needs a `key` in its manifest: a text that matches `^[a-z][a-z0-9-]*$`. Otherwise it gets `plugin.invalid_manifest`.
18. The keys `sys`, `core` and `app` give the same: they belong to the framework and to the app itself.
19. A valid key that several enabled plugins have gives one `plugin.duplicate_key`, which names all of them.
20. The manifest names the plugin's code under `module`: a path that starts with `./`, stays inside the plugin's folder and ends in `.js`, `.mjs` or `.ts`. Anything
    else gives `plugin.invalid_manifest`.
21. One run reports all problems of rules 17 to 20. With one of them, no code of a plugin has run.

### Loading the code

22. The code is loaded from the folder in which the manifest was read, by the path in `module`. Neither `exports` nor another installed copy counts.
23. Everything else that a plugin brings, such as its schema files, is read from the same folder. The result names it.
24. The code of each enabled plugin is loaded, also of one that provides something and was not chosen. No other plugin's code is loaded.
25. Plugins are loaded one after another, in the order of their package names, comparing with `<`.
26. A plugin has 10 seconds. One that needs longer gives `plugin.load_failed`, also when it finished in the end.
27. After a problem, the next plugin is still loaded, so that one run names every plugin that fails.
28. The code gives its plugin as the default export: a plain object, as in RFC 8 rule 50.
29. A missing file, an error while loading, or another default export gives `plugin.load_failed`.
30. So does a `.ts` file below `node_modules`, which Node.js refuses to load. The fix then says that the author has to publish JavaScript. A plugin inside the
    app's own folders may be TypeScript.

### Comparing code and manifest

31. `key`, `provides` and `requires` of the code equal those of the manifest: the same names with the same values. A `provides` or `requires` that is absent equals an
    empty one. A difference gives `plugin.manifest_mismatch`.
32. A capability in `services` that the manifest does not provide gives `plugin.manifest_mismatch`.
33. A capability that the manifest provides and `services` lacks gives `plugin.invalid_manifest`, whether or not the plugin was chosen for it.
34. A field of the code other than `key`, `provides`, `requires` and `services` gives `plugin.manifest_mismatch`. It would otherwise have no effect, and nobody would
    hear of it.
35. One run reports all problems of rules 26 to 34.

### The result

36. The order of `plugins` changes neither the app nor the list of problems.
37. With any problem there is no app.
38. Whoever asked for the app then ends the process, because code that was loaded may still be running.
39. Every text from the configuration, a manifest, a plugin's code or its error is shown as in RFC 8 rules 38 to 40.
40. The text of a plugin's own error stands behind `<plugin> says:`, so nobody takes it for ours.
41. No text of a problem may go into a reply to a request.

### Where it lives

42. The types are in `contracts`, and so are the reader of JSON that finds names written twice, and the function of rule 39: `schema` needs both as well.
43. `readConfig`, `checkKeys`, `loadPlugins` and `loadApp` are in `kernel`.

## Tables and types

No tables. In `contracts`:

```ts
export interface AppConfig extends AppPlugins {
  app: string;
}
// RFC 8, each with the fields that this RFC adds:
export interface PluginManifest {
  format: 1;
  key: string;
  module: string;
  provides?: Record<string, unknown>;
  requires?: Record<string, unknown>;
}
export interface PluginCode {
  key: string;
  provides?: Record<string, string>;
  requires?: Record<string, string>;
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
}

export type LoadCode =
  | "app.config_not_loaded"
  | "app.invalid_config"
  | "plugin.duplicate_key"
  | "plugin.invalid_manifest"
  | "plugin.load_failed"
  | "plugin.manifest_mismatch";
export interface LoadProblem {
  code: LoadCode;
  plugins: string[]; // package names, none for the configuration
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
export function loadApp(
  appFolder: string,
): Promise<{ ok: true; app: LoadedApp } | { ok: false; problems: (LoadProblem | ResolveProblem)[] }>;
```

`readManifests` gives the folder of each manifest with its content (RFC 8 rule 11).

## Errors

| Code                       | When                    | `where`                                                               | `fix`                                                                                             |
| -------------------------- | ----------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `app.config_not_loaded`    | Rules 3 and 4           | `app.config.json`, with line and column if it is not JSON             | Create the file, or repair it at that place                                                       |
| `app.invalid_config`       | Rule 14                 | `app.config.json: <place>`                                            | What is expected there, or the suggestion                                                         |
| `plugin.invalid_manifest`  | Rules 17, 18, 20 and 33 | `<plugin>: key`, `<plugin>: module` or `<plugin>: provides["<name>"]` | Tell the plugin's author; for rule 33 the service is missing                                      |
| `plugin.duplicate_key`     | Rule 19                 | `<plugin>: key`, for each                                             | Disable all but one                                                                               |
| `plugin.load_failed`       | Rules 26, 29 and 30     | `<plugin>: <path of its module>`                                      | By reason: not finished in time, file missing, no plugin in it, TypeScript only, or its own error |
| `plugin.manifest_mismatch` | Rules 31, 32 and 34     | `<plugin>: <field>`, with the name inside it                          | The author has to build the manifest again. Both values are shown                                 |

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

| Alternative                             | Why not                                                                                                                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.config.ts`                         | It is what developers know, with comments and types. But reading it runs it: a stranger's app, a plugin loaded before the checks, a wait without an end, a password in an error. Each needs a guard, and one case has none |
| Finding the code through `exports`      | Node.js offers this only from the place of the caller or with the rules of `require`. Tried: a package with only an `import` entry is not found, and with two copies the wrong one can be taken                            |
| Loading all plugins at the same time    | Faster when files are slow to read. But one plugin that computes for 11 seconds makes the others look late as well                                                                                                         |
| Stopping at the first plugin that fails | One run for each fault                                                                                                                                                                                                     |
| Letting unknown fields pass             | A plugin with a hook would load in a version without hooks, and its hook would never run                                                                                                                                   |

## Left out

- Settings of plugins and secrets, the prefix of events, and values from outside. Until they are designed, their names are unknown (rule 5).
- The lock file, `start` and `stop`, their order, and when an app is ready.
- The JSON Schema file that `$schema` names, with which an editor completes the configuration.
- How a plugin's manifest is built from its code. Until then it is written by hand, and rule 31 finds a mistake.
- Loading again after a change. The process starts anew.

## How to test it

Small packages in a temporary folder. Each writes a file when it is loaded, so a test sees whether its code ran.

| Criteria | Rules              | Test                                                                                                                                                                                                                                                                            |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-011.1  | 1 to 16            | One file for each kind of mistake, one with three. `__proto__` in `providers`, and the same name twice, once with an escape. A file with program code, which would write a file. A token in a plugin's name, and in a file that is not JSON: it stands in no text of the result |
| S-011.2  | 17 to 24           | For a wrong configuration, an app that does not resolve, a bad key and a bad `module`: no file was written. Two copies of `mail-a`: the one whose manifest was read. A path with `..`                                                                                           |
| S-011.3  | 25 to 30, 35 to 38 | The limit is a value that the test sets to 50 ms. One that never finishes, one that computes too long, and the next one: only the first two are named. Two that throw                                                                                                           |
| S-011.4  | 31 to 34           | Each field different, only in the code, only in the manifest                                                                                                                                                                                                                    |
| S-011.5  | 16, 39 to 41       | A name in the configuration, a key, a service name and an error, each with a line break, an escape character and U+200B                                                                                                                                                         |

A test with 50 plugins has to show how long an app takes to load (Q-FND-6). It is no part of `check`.

## Changes

None.
